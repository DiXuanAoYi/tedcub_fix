import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadProjectRules } from "@chat-sop/harness-pi";
import { isSensitiveSecretPath, isUncOrDevicePath } from "./lan-access.js";

export type RoomWorkspaceMode = "auto" | "project" | "temp";

export interface RoomWorkspaceBinding {
  roomId: string;
  mode: RoomWorkspaceMode;
  projectDir?: string;
  rulesDisabled?: boolean;
  updatedAt: string;
}

export interface RoomWorkspaceSnapshot {
  roomId: string;
  mode: RoomWorkspaceMode;
  projectDir: string | null;
  tempDir: string;
  effectiveDir: string;
  exists: boolean;
  isGitRepo: boolean;
  tempFileCount: number;
  rulesDisabled?: boolean;
  rulesFile?: {
    fileName: string;
    filePath: string;
    originalChars: number;
    truncated: boolean;
    preview: string;
  } | null;
  updatedAt?: string;
}

export class RoomWorkspaceStore {
  public readonly filePath: string;
  public readonly tempRootDir: string;

  constructor(private readonly dataDir: string) {
    this.filePath = path.join(dataDir, "tedcub-room-workspaces.json");
    this.tempRootDir = path.join(dataDir, "temp-workspaces");
  }

  private readAll(): Record<string, RoomWorkspaceBinding> {
    try {
      if (!fs.existsSync(this.filePath)) return {};
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
      return raw as Record<string, RoomWorkspaceBinding>;
    } catch {
      return {};
    }
  }

  private writeAll(map: Record<string, RoomWorkspaceBinding>): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(map, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  getTempDirForRoom(roomId: string): string {
    const safeId = roomId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "default";
    return path.join(this.tempRootDir, safeId);
  }

  getBinding(roomId: string): RoomWorkspaceBinding | null {
    const all = this.readAll();
    return all[roomId] ?? null;
  }

  /**
   * Returns explicit bound directory if the room is explicitly set to "project" or "temp",
   * otherwise `null` (letting kernel fall back to auto-inferred focusDir / fallback workspace).
   */
  resolveExplicitDir(roomId?: string): string | null {
    if (!roomId) return null;
    const binding = this.getBinding(roomId);
    if (!binding) return null;
    if (binding.mode === "project" && binding.projectDir) {
      const resolved = path.resolve(binding.projectDir);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        return resolved;
      }
      return null;
    }
    if (binding.mode === "temp") {
      const tDir = this.getTempDirForRoom(roomId);
      fs.mkdirSync(tDir, { recursive: true });
      return tDir;
    }
    return null;
  }

  setProject(roomId: string, dirPath: string): RoomWorkspaceBinding {
    const raw = dirPath.trim();
    if (!raw || isUncOrDevicePath(raw)) {
      throw new Error("安全策略拒绝空的或 UNC/设备路径");
    }
    const resolved = path.resolve(raw);
    if (isSensitiveSecretPath(resolved)) {
      throw new Error("安全策略禁止绑定密钥/凭证类敏感目录");
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`目录不存在或不是有效文件夹：${resolved}`);
    }
    const real = fs.realpathSync(resolved);
    if (isSensitiveSecretPath(real)) {
      throw new Error("安全策略禁止绑定密钥/凭证类敏感目录");
    }
    const all = this.readAll();
    const prev = all[roomId];
    const binding: RoomWorkspaceBinding = {
      roomId,
      mode: "project",
      projectDir: real,
      ...(prev?.rulesDisabled ? { rulesDisabled: true } : {}),
      updatedAt: new Date().toISOString(),
    };
    all[roomId] = binding;
    this.writeAll(all);
    return binding;
  }

  setTemp(roomId: string): RoomWorkspaceBinding {
    const tDir = this.getTempDirForRoom(roomId);
    fs.mkdirSync(tDir, { recursive: true });
    const all = this.readAll();
    const prev = all[roomId];
    const binding: RoomWorkspaceBinding = {
      roomId,
      mode: "temp",
      ...(prev?.projectDir ? { projectDir: prev.projectDir } : {}),
      ...(prev?.rulesDisabled ? { rulesDisabled: true } : {}),
      updatedAt: new Date().toISOString(),
    };
    all[roomId] = binding;
    this.writeAll(all);
    return binding;
  }

  setRulesDisabled(roomId: string, disabled: boolean): void {
    const all = this.readAll();
    const prev = all[roomId] ?? {
      roomId,
      mode: "auto" as RoomWorkspaceMode,
      updatedAt: new Date().toISOString(),
    };
    all[roomId] = {
      ...prev,
      rulesDisabled: disabled,
      updatedAt: new Date().toISOString(),
    };
    this.writeAll(all);
  }

  isRulesDisabled(roomId: string): boolean {
    return this.getBinding(roomId)?.rulesDisabled === true;
  }

  resetAuto(roomId: string): void {
    const all = this.readAll();
    const prev = all[roomId];
    if (prev) {
      if (prev.rulesDisabled) {
        all[roomId] = {
          roomId,
          mode: "auto",
          rulesDisabled: true,
          updatedAt: new Date().toISOString(),
        };
      } else {
        delete all[roomId];
      }
      this.writeAll(all);
    }
  }

  clearTemp(roomId: string): { clearedCount: number; tempDir: string } {
    const tDir = this.getTempDirForRoom(roomId);
    let clearedCount = 0;
    if (fs.existsSync(tDir)) {
      const entries = fs.readdirSync(tDir);
      clearedCount = entries.length;
      for (const name of entries) {
        fs.rmSync(path.join(tDir, name), { recursive: true, force: true });
      }
    } else {
      fs.mkdirSync(tDir, { recursive: true });
    }
    return { clearedCount, tempDir: tDir };
  }

  getSnapshot(roomId: string, autoResolvedDir: string): RoomWorkspaceSnapshot {
    const binding = this.getBinding(roomId);
    const mode: RoomWorkspaceMode = binding?.mode ?? "auto";
    const tempDir = this.getTempDirForRoom(roomId);
    let tempFileCount = 0;
    try {
      if (fs.existsSync(tempDir)) {
        tempFileCount = fs.readdirSync(tempDir).length;
      }
    } catch {
      // ignore
    }
    const explicit = this.resolveExplicitDir(roomId);
    const effectiveDir = explicit || autoResolvedDir;
    const exists = Boolean(effectiveDir && fs.existsSync(effectiveDir));
    const isGitRepo = Boolean(exists && fs.existsSync(path.join(effectiveDir, ".git")));
    const rulesDisabled = binding?.rulesDisabled === true;
    const loadedRules = exists ? loadProjectRules(effectiveDir, { disabled: false }) : null;
    return {
      roomId,
      mode,
      projectDir: binding?.projectDir ?? null,
      tempDir,
      effectiveDir,
      exists,
      isGitRepo,
      tempFileCount,
      rulesDisabled,
      rulesFile: loadedRules
        ? {
            fileName: loadedRules.fileName,
            filePath: loadedRules.filePath,
            originalChars: loadedRules.originalChars,
            truncated: loadedRules.truncated,
            preview: loadedRules.content.slice(0, 600),
          }
        : null,
      updatedAt: binding?.updatedAt,
    };
  }

  revealDir(targetDir: string): void {
    const resolved = path.resolve(targetDir);
    if (!fs.existsSync(resolved)) {
      fs.mkdirSync(resolved, { recursive: true });
    }
    if (process.platform === "win32") {
      spawn("explorer.exe", [resolved], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [resolved], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [resolved], { detached: true, stdio: "ignore" }).unref();
    }
  }
}
