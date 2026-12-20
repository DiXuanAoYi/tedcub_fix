#!/usr/bin/env node
// Tedcub 长任务脱离启动器（零依赖、跨平台）。
//
// 为什么需要它：agy 守护进程在一轮结束约 75 秒后会被回收，回收时按进程组整组终止；
// 用 `nohup cmd &` 起的后台构建/渲染与守护进程同组，会被一起杀掉（日志没有结束标记）。
// macOS 没有 `setsid` 命令，这里用 Node 的 `detached: true`（POSIX 下即 setsid）
// 让长任务进入独立会话，彻底脱离 agy 的进程组。
// 同时自动把长任务登记进 runtime-jobs.json 公共账本，供全机「算力红绿灯」跨房间感知。
//
// 用法：
//   node <prototype>/scripts/detach.mjs [--log <file>] [--cwd <dir>] [--room <id>] [--label <text>] [--category <heavy|scan|light>] -- <command> [args...]
// 输出一行 JSON：{"pid":123,"logPath":"...","category":"heavy","exitMarker":"__TEDCUB_EXIT:<code>__"}
// 任务结束时会在日志末尾追加 `__TEDCUB_EXIT:<code>__`，可配合
// tedcub_schedule(purpose="self_check", pid, logPath) 复查。
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
let logPath = "";
let cwd = process.cwd();
let roomId = process.env.TEDCUB_ROOM_ID || "";
let label = process.env.TEDCUB_JOB_LABEL || "";
let explicitCategory = "";

const sep = argv.indexOf("--");
const opts = sep >= 0 ? argv.slice(0, sep) : [];
const cmd = sep >= 0 ? argv.slice(sep + 1) : argv;
for (let i = 0; i < opts.length; i += 1) {
  if (opts[i] === "--log") logPath = opts[++i] || "";
  else if (opts[i] === "--cwd") cwd = opts[++i] || cwd;
  else if (opts[i] === "--room") roomId = opts[++i] || roomId;
  else if (opts[i] === "--label") label = opts[++i] || label;
  else if (opts[i] === "--category") explicitCategory = opts[++i] || explicitCategory;
}
if (cmd.length === 0) {
  console.error("usage: detach.mjs [--log <file>] [--cwd <dir>] [--room <id>] [--label <text>] [--category <heavy|scan|light>] -- <command> [args...]");
  process.exit(2);
}
if (!logPath) {
  logPath = path.join(os.tmpdir(), `tedcub-job-${Date.now()}.log`);
}
logPath = path.resolve(logPath);
fs.mkdirSync(path.dirname(logPath), { recursive: true });

function inferCategory(cmdParts) {
  if (explicitCategory === "heavy" || explicitCategory === "scan" || explicitCategory === "light") {
    return explicitCategory;
  }
  const full = cmdParts.join(" ");
  if (
    /(?:^|[\\/\s"'])(?:ffmpeg|ffprobe|hyperframes|remotion|xcodebuild|swift\s+build|cargo\s+build|docker\s+build|cmake\s+--build)\b|build-dmg\.sh|build-app\.(?:sh|ps1)|render_part|render_(?:master|video|scene|demo|muse)|compose_demo_video|tts_timeline|build_s\d+|assemble_master|prepare_segmented_audio/i.test(
      full,
    )
  ) {
    return "heavy";
  }
  if (/(?:^|[\\/\s"'])(?:grep|egrep|fgrep)\b[^\n]*\s-[a-zA-Z]*[rR]|(?:^|[\\/\s"'])find\b/i.test(full)) {
    return "scan";
  }
  return "light";
}

function resolveRuntimeJobsFile() {
  const explicit = process.env.TEDCUB_RUNTIME_JOBS_FILE?.trim();
  if (explicit) return path.resolve(explicit);
  const dataDir = process.env.TEDCUB_DATA_DIR?.trim();
  const base = dataDir ? path.resolve(dataDir) : path.join(os.homedir(), ".tedcub");
  return path.join(base, "runtime-jobs.json");
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function registerDetachedJob(record) {
  if (!record.pid) return;
  try {
    const file = resolveRuntimeJobsFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let list = [];
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        if (Array.isArray(parsed)) {
          list = parsed.filter((item) => item && typeof item.pid === "number" && isPidAlive(item.pid));
        }
      } catch {
        list = [];
      }
    }
    list.push(record);
    // Keep ledger bounded and clean
    if (list.length > 64) {
      list = list.slice(-64);
    }
    const tmpFile = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, `${JSON.stringify(list, null, 2)}\n`, "utf8");
    fs.renameSync(tmpFile, file);
  } catch {
    // Never fail detached spawn due to ledger I/O
  }
}

const category = inferCategory(cmd);
const commandPreview = cmd.join(" ").slice(0, 140);

// 用包装层保证命令结束后一定写入退出哨兵，便于 self_check 0-token 判定。
// Windows 下直接通过独立的 Node 子进程启动目标命令，避免 cmd.exe 参数转义破坏引号与 %VAR%/!VAR! 环境变量展开。
const out = fs.openSync(logPath, "a");
let child;
if (process.platform === "win32") {
  const supervisorScript = [
    'const fs = require("node:fs");',
    'const { spawn } = require("node:child_process");',
    'const cmd = JSON.parse(process.env.TEDCUB_DETACH_CMD_JSON || "[]");',
    'const logPath = process.env.TEDCUB_DETACH_LOG_PATH;',
    'const cwd = process.env.TEDCUB_DETACH_CWD || process.cwd();',
    'const writeExit = (code) => { try { fs.appendFileSync(logPath, `\\n__TEDCUB_EXIT:${code}__\\n`); } catch {} };',
    'if (!Array.isArray(cmd) || cmd.length === 0) { writeExit(1); process.exit(1); }',
    'const outFd = fs.openSync(logPath, "a");',
    'const isBatch = /\\.(?:cmd|bat)$/i.test(String(cmd[0]));',
    'const c = spawn(String(cmd[0]), cmd.slice(1).map(String), { cwd, stdio: ["ignore", outFd, outFd], windowsHide: true, shell: isBatch });',
    'let done = false;',
    'const finish = (code) => { if (done) return; done = true; try { fs.closeSync(outFd); } catch {} writeExit(code); process.exit(code); };',
    'c.on("error", (err) => { try { fs.appendFileSync(logPath, `\\n[detach] spawn error: ${err && err.message || err}\\n`); } catch {} finish(1); });',
    'c.on("close", (code) => finish(typeof code === "number" ? code : 1));',
  ].join(" ");
  child = spawn(process.execPath, ["-e", supervisorScript], {
    cwd,
    detached: true,
    stdio: ["ignore", out, out],
    windowsHide: true,
    env: {
      ...process.env,
      TEDCUB_DETACH_CMD_JSON: JSON.stringify(cmd),
      TEDCUB_DETACH_LOG_PATH: logPath,
      TEDCUB_DETACH_CWD: cwd,
    },
  });
} else {
  const quoted = cmd.map((a) => `'${String(a).replace(/'/g, `'\\''`)}'`).join(" ");
  const script = `${quoted}; echo "__TEDCUB_EXIT:$?__"`;
  child = spawn("/bin/sh", ["-c", script], {
    cwd,
    detached: true,
    stdio: ["ignore", out, out],
  });
}
try {
  fs.closeSync(out);
} catch {
  // ignore
}
child.unref();

registerDetachedJob({
  id: `job_${crypto.randomBytes(4).toString("hex")}`,
  pid: child.pid,
  pgid: child.pid,
  roomId: roomId || "detached",
  label: label || path.basename(cmd[0] || "detached-job"),
  category,
  commandPreview,
  logPath,
  startedAt: new Date().toISOString(),
});

console.log(JSON.stringify({ pid: child.pid, logPath, category, exitMarker: "__TEDCUB_EXIT:<code>__" }));
