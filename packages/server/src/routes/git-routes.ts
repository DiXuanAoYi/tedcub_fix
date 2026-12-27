import type { Hono } from "hono";
import { isUncOrDevicePath } from "../lan-access.js";
import {
  cancelGitGateRun,
  inspectGitGate,
  promoteGitGateBaseline,
  readGitGateHtmlReport,
  startGitGateRun,
  type GitGateMode,
  type GitGateReportKind,
} from "../git-gate-service.js";
import {
  getGitStatus,
  gitCommit,
  gitCreateCheckpoint,
  gitDiffCheckpoint,
  gitDiscardFile,
  gitGetFileDiff,
  gitGetWorktreeDiff,
  gitInitRepo,
  gitListCheckpoints,
  gitPull,
  gitPush,
  gitRestoreCheckpoint,
  gitSetRemote,
  gitStageFiles,
  gitSuggestCommitMessage,
  gitSwitchBranch,
  gitUnstageFiles,
} from "../git-service.js";

export interface GitRouteDeps {
  /** 解析房间默认工作目录，用于 /api/git/status 在只给 roomId 时定位仓库 */
  resolveDefaultWorkDir: (roomId: string) => string;
  /** 缺省仓库定位（prototypeRoot） */
  defaultDir: string;
  /** 可选的工作区目录边界校验（拒绝未授权宿主机目录） */
  isAllowedGitDir?: (dir: string) => boolean;
}

/**
 * Git 域路由（/api/git/*）。
 * 纯依赖注入：只调用 git-service 纯函数与目录解析依赖，不接触 kernel / engine 状态。
 */
export function registerGitRoutes(app: Hono, deps: GitRouteDeps): void {
  const checkDirAllowed = (dir: string): { ok: true } | { ok: false; error: string; status: 400 | 403 } => {
    if (!dir || isUncOrDevicePath(dir)) {
      return { ok: false, error: "安全策略拒绝空目录、UNC 或设备路径", status: 400 };
    }
    if (deps.isAllowedGitDir && !deps.isAllowedGitDir(dir)) {
      return { ok: false, error: "目标目录不在已授权的工作区范围内", status: 403 };
    }
    return { ok: true };
  };

  app.get("/api/git/status", async (c) => {
    const dir = (c.req.query("dir") || "").trim();
    const roomId = (c.req.query("roomId") || "").trim();
    const target = dir || (roomId ? deps.resolveDefaultWorkDir(roomId) : deps.defaultDir);
    const guard = checkDirAllowed(target);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    const status = await getGitStatus(target);
    return c.json({ ok: !status.error, status });
  });

  app.post("/api/git/init", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      dir?: string;
      branch?: string;
      remoteUrl?: string;
      createGitignore?: boolean;
    };
    if (!body.dir) return c.json({ ok: false, error: "缺少目录参数 dir" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const res = await gitInitRepo(body.dir, body);
      return c.json(res);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "Git 初始化失败" }, 400);
    }
  });

  app.post("/api/git/remote", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string; remoteUrl?: string };
    if (!body.dir || !body.remoteUrl) return c.json({ ok: false, error: "缺少 dir 或 remoteUrl" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const res = await gitSetRemote(body.dir, body.remoteUrl);
      return c.json(res);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "更新远程地址失败" }, 400);
    }
  });

  app.post("/api/git/branch", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      dir?: string;
      branch?: string;
      create?: boolean;
    };
    if (!body.dir || !body.branch) return c.json({ ok: false, error: "缺少 dir 或 branch" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const res = await gitSwitchBranch(body.dir, { branch: body.branch, create: body.create });
      return c.json(res);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "切换分支失败" }, 400);
    }
  });

  app.post("/api/git/stage", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string; files?: string[] | "all" };
    if (!body.dir) return c.json({ ok: false, error: "缺少 dir" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const status = await gitStageFiles(body.dir, body.files ?? "all");
      return c.json({ ok: true, status });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "暂存失败" }, 400);
    }
  });

  app.post("/api/git/unstage", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string; files?: string[] | "all" };
    if (!body.dir) return c.json({ ok: false, error: "缺少 dir" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const status = await gitUnstageFiles(body.dir, body.files ?? "all");
      return c.json({ ok: true, status });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "取消暂存失败" }, 400);
    }
  });

  app.post("/api/git/discard", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string; file?: string; untracked?: boolean };
    if (!body.dir || !body.file) return c.json({ ok: false, error: "缺少 dir 或 file" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const status = await gitDiscardFile(body.dir, body.file, body.untracked);
      return c.json({ ok: true, status });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "撤销修改失败" }, 400);
    }
  });

  app.get("/api/git/diff", async (c) => {
    const dir = (c.req.query("dir") || "").trim();
    const file = (c.req.query("file") || "").trim();
    const staged = c.req.query("staged") === "1";
    if (!dir || !file) return c.json({ ok: false, error: "缺少 dir 或 file" }, 400);
    const guard = checkDirAllowed(dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const diff = await gitGetFileDiff(dir, file, staged);
      return c.json({ ok: true, ...diff });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "读取 Diff 失败" }, 400);
    }
  });

  // Whole-worktree diff text — consumed by the composer `@git diff` context reference.
  app.get("/api/git/diff-all", async (c) => {
    const dir = (c.req.query("dir") || "").trim();
    const roomId = (c.req.query("roomId") || "").trim();
    const maxParam = c.req.query("maxChars");
    const maxRaw = maxParam && maxParam.trim() ? Number(maxParam) : NaN;
    const maxChars = Number.isFinite(maxRaw) ? Math.max(2000, Math.min(120000, Math.floor(maxRaw))) : 30000;
    const target = dir || (roomId ? deps.resolveDefaultWorkDir(roomId) : deps.defaultDir);
    const guard = checkDirAllowed(target);
    if (!guard.ok) return c.json({ ok: false, isRepo: false, error: guard.error }, guard.status);
    try {
      const res = await gitGetWorktreeDiff(target, maxChars);
      return c.json(res, res.ok ? 200 : 400);
    } catch (err) {
      return c.json(
        { ok: false, isRepo: false, error: (err as Error)?.message || "读取工作区 diff 失败" },
        500,
      );
    }
  });

  app.post("/api/git/suggest-commit", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string };
    if (!body.dir) return c.json({ ok: false, error: "缺少 dir" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    const message = await gitSuggestCommitMessage(body.dir);
    return c.json({ ok: true, message });
  });

  app.post("/api/git/commit", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      dir?: string;
      message?: string;
      confirmSecrets?: boolean;
    };
    if (!body.dir || !body.message) return c.json({ ok: false, error: "缺少 dir 或 message" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const res = await gitCommit(body.dir, {
        message: body.message,
        confirmSecrets: Boolean(body.confirmSecrets),
      });
      return c.json(res, res.ok ? 200 : 409);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "Commit 失败" }, 400);
    }
  });

  app.post("/api/git/pull", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string };
    if (!body.dir) return c.json({ ok: false, error: "缺少 dir" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const res = await gitPull(body.dir);
      return c.json(res);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "Git Pull 失败" }, 400);
    }
  });

  app.post("/api/git/push", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string };
    if (!body.dir) return c.json({ ok: false, error: "缺少 dir" }, 400);
    const guard = checkDirAllowed(body.dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const res = await gitPush(body.dir);
      return c.json(res);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "Git Push 失败" }, 400);
    }
  });

  // ===== Release Gate Routes (strict whitelist scripts only) =====
  app.get("/api/git/gate/status", (c) => {
    const dir = (c.req.query("dir") || "").trim();
    const roomId = (c.req.query("roomId") || "").trim();
    const target = dir || (roomId ? deps.resolveDefaultWorkDir(roomId) : deps.defaultDir);
    const guard = checkDirAllowed(target);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    return c.json({ ok: true, gate: inspectGitGate(target) });
  });

  app.post("/api/git/gate/run", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string; mode?: string };
    const dir = typeof body.dir === "string" ? body.dir.trim() : "";
    if (!dir) return c.json({ ok: false, error: "缺少 dir" }, 400);
    const mode = body.mode === "full" ? "full" : body.mode === "quick" ? "quick" : null;
    if (!mode) return c.json({ ok: false, error: "mode 必须是 quick 或 full" }, 400);
    const guard = checkDirAllowed(dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    const res = startGitGateRun(dir, mode as GitGateMode);
    if (!res.ok) {
      return c.json({ ok: false, error: res.error, gate: res.status }, res.code);
    }
    return c.json({ ok: true, gate: res.status }, 202);
  });

  app.post("/api/git/gate/cancel", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string };
    if (body.dir && body.dir.trim()) {
      const guard = checkDirAllowed(body.dir.trim());
      if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    }
    return c.json(cancelGitGateRun());
  });

  app.post("/api/git/gate/baseline", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string };
    const dir = typeof body.dir === "string" ? body.dir.trim() : "";
    if (!dir) return c.json({ ok: false, error: "缺少 dir" }, 400);
    const guard = checkDirAllowed(dir);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    const res = promoteGitGateBaseline(dir);
    if (!res.ok) return c.json({ ok: false, error: res.error }, 400);
    return c.json({ ok: true, gate: res.status });
  });

  app.get("/api/git/gate/report", (c) => {
    const dir = (c.req.query("dir") || "").trim();
    const roomId = (c.req.query("roomId") || "").trim();
    const kind = ((c.req.query("kind") || "latest").trim() || "latest") as GitGateReportKind;
    const target = dir || (roomId ? deps.resolveDefaultWorkDir(roomId) : deps.defaultDir);
    const guard = checkDirAllowed(target);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    const res = readGitGateHtmlReport(target, kind);
    if (!res.ok) return c.json({ ok: false, error: res.error }, res.status);
    c.header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:;",
    );
    return c.html(res.html);
  });

  // ==================== NS-2: Time-Travel Checkpoints ====================
  app.get("/api/git/checkpoints", async (c) => {
    const dir = (c.req.query("dir") || "").trim();
    const roomId = (c.req.query("roomId") || "").trim();
    const target = dir || (roomId ? deps.resolveDefaultWorkDir(roomId) : deps.defaultDir);
    const guard = checkDirAllowed(target);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const checkpoints = await gitListCheckpoints(target);
      return c.json({ ok: true, checkpoints });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "读取快照失败" }, 400);
    }
  });

  app.post("/api/git/checkpoints", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      dir?: string;
      roomId?: string;
      label?: string;
    };
    const target =
      (body.dir || "").trim() || (body.roomId ? deps.resolveDefaultWorkDir(body.roomId) : deps.defaultDir);
    const guard = checkDirAllowed(target);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const checkpoint = await gitCreateCheckpoint(target, body.label);
      return c.json({ ok: true, checkpoint }, 201);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "创建快照失败" }, 400);
    }
  });

  app.get("/api/git/checkpoints/:id/diff", async (c) => {
    const dir = (c.req.query("dir") || "").trim();
    const roomId = (c.req.query("roomId") || "").trim();
    const target = dir || (roomId ? deps.resolveDefaultWorkDir(roomId) : deps.defaultDir);
    const guard = checkDirAllowed(target);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const res = await gitDiffCheckpoint(target, c.req.param("id"));
      return c.json({ ok: true, ...res });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "对比快照失败" }, 400);
    }
  });

  app.post("/api/git/checkpoints/:id/restore", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dir?: string; roomId?: string };
    const target =
      (body.dir || "").trim() || (body.roomId ? deps.resolveDefaultWorkDir(body.roomId) : deps.defaultDir);
    const guard = checkDirAllowed(target);
    if (!guard.ok) return c.json({ ok: false, error: guard.error }, guard.status);
    try {
      const res = await gitRestoreCheckpoint(target, c.req.param("id"));
      return c.json(res);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "回溯快照失败" }, 400);
    }
  });
}
