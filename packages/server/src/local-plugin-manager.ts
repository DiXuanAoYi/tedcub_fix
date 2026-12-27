import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { CreateTemplateInput, TemplateStore, WorkflowTemplateCategory } from "./template-store.js";
import type { HookPhase } from "./audit-webhooks.js";
import { writeJsonAtomic } from "./json-store.js";
import { assertSafePublicHttpUrl, isPrivateOrReservedIp } from "./ssrf-guard.js";

export const TEDCUB_PLUGIN_MANIFEST_VERSION = 1;
export const TEDCUB_PLUGIN_MANIFEST_FILES = ["tedcub-plugin.json", "plugin.json"] as const;

export const PLUGIN_PERMISSIONS = [
  "rooms:read",
  "messages:read",
  "messages:write",
  "schedules:read",
  "schedules:write",
  "templates:read",
  "templates:write",
  "mission:read",
  "audit:read",
  "mcp:stdio",
  "mcp:http",
  "exec:hook",
  "network:outbound",
] as const;

export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];

export interface PluginMcpServerSpec {
  id: string;
  label?: string;
  description?: string;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

export interface PluginSkillSpec {
  id: string;
  title?: string;
  description?: string;
  file: string;
}

export interface PluginHookSpec {
  name: string;
  phase: HookPhase;
  command: string;
  args?: string[];
  cwd?: string;
  timeoutMs?: number;
}

export interface PluginTemplateSpec {
  name: string;
  nameEn?: string;
  description?: string;
  descriptionEn?: string;
  category?: WorkflowTemplateCategory;
  kind?: "direct" | "group";
  icon?: string;
  tags?: string[];
  sopName?: string;
  sopGoal?: string;
  kickoffPrompt?: string;
  personas: CreateTemplateInput["personas"];
}

export interface PluginCapabilitiesSpec {
  mcpServers?: PluginMcpServerSpec[];
  skills?: PluginSkillSpec[];
  hooks?: PluginHookSpec[];
  templates?: PluginTemplateSpec[];
}

export interface TedcubPluginManifestV1 {
  manifestVersion: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  homepage?: string;
  icon?: string;
  minTedcubVersion?: string;
  permissions?: PluginPermission[];
  capabilities?: PluginCapabilitiesSpec;
}

export interface InstalledLocalPlugin {
  id: string;
  manifest: TedcubPluginManifestV1;
  enabled: boolean;
  installMode: "local-copy" | "inline";
  sourcePath?: string;
  dirPath: string;
  installedAt: string;
  updatedAt: string;
  requiresReview: boolean;
  lastError?: string | null;
}

export interface LocalPluginContributionSummary {
  mcpServers: Array<PluginMcpServerSpec & { pluginId: string; pluginName: string }>;
  skills: Array<PluginSkillSpec & { pluginId: string; pluginName: string; absPath: string }>;
  hooks: Array<PluginHookSpec & { pluginId: string; pluginName: string }>;
  templates: Array<PluginTemplateSpec & { pluginId: string; pluginName: string }>;
}

export interface ManifestValidationResult {
  ok: boolean;
  manifest?: TedcubPluginManifestV1;
  errors: string[];
  warnings: string[];
  requiresReview: boolean;
}

const VALID_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const VALID_VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9._-]+)?$/;
const VALID_PERMISSIONS = new Set<string>(PLUGIN_PERMISSIONS);
const VALID_HOOK_PHASES = new Set<HookPhase>([
  "pre_turn",
  "post_turn",
  "pre_tool",
  "post_tool",
  "on_error",
  "on_abort",
]);
const VALID_TEMPLATE_CATEGORIES = new Set<string>([
  "engineering",
  "debugging",
  "audit",
  "content",
  "research",
  "custom",
]);
const SKIP_COPY_NAMES = new Set([".git", "node_modules", ".DS_Store", "Thumbs.db"]);

export interface PluginPermissionDiff {
  added: PluginPermission[];
  removed: PluginPermission[];
  unchanged: PluginPermission[];
  escalated: boolean;
}

const HIGH_RISK_PERMISSIONS = new Set<PluginPermission>([
  "exec:hook",
  "mcp:stdio",
  "mcp:http",
  "network:outbound",
  "messages:write",
  "schedules:write",
]);

export function computePluginPermissionDiff(
  previousPermissions: readonly PluginPermission[] = [],
  nextPermissions: readonly PluginPermission[] = [],
): PluginPermissionDiff {
  const prevSet = new Set(previousPermissions);
  const nextSet = new Set(nextPermissions);
  const added = nextPermissions.filter((p) => !prevSet.has(p));
  const removed = previousPermissions.filter((p) => !nextSet.has(p));
  const unchanged = nextPermissions.filter((p) => prevSet.has(p));
  const escalated = added.some((p) => HIGH_RISK_PERMISSIONS.has(p));
  return { added, removed, unchanged, escalated };
}

const BLOCKED_PLUGIN_GIT_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
]);

export function isAllowedPluginGitUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return false;
  if (/[\x00-\x1f\s;|&`$<>\\]/.test(trimmed)) return false;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:") return false;
    if (!u.hostname || u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (
      !host ||
      BLOCKED_PLUGIN_GIT_HOSTS.has(host) ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".nip.io") ||
      host.endsWith(".sslip.io") ||
      host.endsWith(".xip.io")
    ) {
      return false;
    }
    if (net.isIP(host) !== 0 && isPrivateOrReservedIp(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isPathInsideDir(baseDir: string, targetPath: string): boolean {
  const baseResolved = path.resolve(baseDir);
  const targetResolved = path.resolve(targetPath);
  const rel = path.relative(baseResolved, targetResolved);
  if (!rel) return true;
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

function isSafeRelativePath(raw: string): boolean {
  if (!raw || raw.includes("\0")) return false;
  if (path.isAbsolute(raw)) return false;
  const normalized = path.posix.normalize(raw.replace(/\\/g, "/"));
  if (normalized.startsWith("..") || normalized === "." || normalized.includes("/../")) {
    return false;
  }
  return true;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === "object" && !Array.isArray(v));
}

function sanitizeStringRecord(raw: unknown): Record<string, string> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = k.trim();
    if (!key) continue;
    if (typeof v === "string") out[key] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function validatePluginManifest(raw: unknown): ManifestValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isRecord(raw)) {
    return {
      ok: false,
      errors: ["Manifest 必须是 JSON 对象"],
      warnings,
      requiresReview: false,
    };
  }

  if (raw.manifestVersion !== TEDCUB_PLUGIN_MANIFEST_VERSION) {
    errors.push(`manifestVersion 必须为 ${TEDCUB_PLUGIN_MANIFEST_VERSION}`);
  }

  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!VALID_ID_RE.test(id)) {
    errors.push("id 格式无效：须为 2–64 位小写字母、数字、点、短横线或下划线");
  }

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name.length > 80) {
    errors.push("name 不能为空且长度不超过 80 个字符");
  }

  const version = typeof raw.version === "string" ? raw.version.trim() : "";
  if (!VALID_VERSION_RE.test(version)) {
    errors.push("version 须遵循语义化版本格式（如 1.0.0）");
  }

  const description =
    typeof raw.description === "string" ? raw.description.trim().slice(0, 500) : undefined;
  const author = typeof raw.author === "string" ? raw.author.trim().slice(0, 120) : undefined;
  const icon = typeof raw.icon === "string" ? raw.icon.trim().slice(0, 16) : undefined;
  const minTedcubVersion =
    typeof raw.minTedcubVersion === "string" ? raw.minTedcubVersion.trim().slice(0, 32) : undefined;

  let homepage: string | undefined;
  if (raw.homepage !== undefined) {
    if (typeof raw.homepage !== "string" || !isValidHttpUrl(raw.homepage.trim())) {
      errors.push("homepage 必须是有效的 http/https URL");
    } else {
      homepage = raw.homepage.trim();
    }
  }

  const permissions: PluginPermission[] = [];
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions)) {
      errors.push("permissions 必须是字符串数组");
    } else {
      for (const item of raw.permissions) {
        if (typeof item !== "string" || !VALID_PERMISSIONS.has(item)) {
          errors.push(`未知权限声明：${String(item)}`);
        } else if (!permissions.includes(item as PluginPermission)) {
          permissions.push(item as PluginPermission);
        }
      }
    }
  }

  const capabilities: PluginCapabilitiesSpec = {};
  if (raw.capabilities !== undefined) {
    if (!isRecord(raw.capabilities)) {
      errors.push("capabilities 必须是对象");
    } else {
      // mcpServers
      if (raw.capabilities.mcpServers !== undefined) {
        if (!Array.isArray(raw.capabilities.mcpServers)) {
          errors.push("capabilities.mcpServers 必须是数组");
        } else {
          const mcpServers: PluginMcpServerSpec[] = [];
          const seen = new Set<string>();
          for (const [idx, item] of raw.capabilities.mcpServers.entries()) {
            if (!isRecord(item)) {
              errors.push(`capabilities.mcpServers[${idx}] 必须是对象`);
              continue;
            }
            const mid = typeof item.id === "string" ? item.id.trim() : "";
            if (!VALID_ID_RE.test(mid)) {
              errors.push(`capabilities.mcpServers[${idx}].id 格式无效`);
              continue;
            }
            if (seen.has(mid)) {
              errors.push(`capabilities.mcpServers[${idx}].id 重复：${mid}`);
              continue;
            }
            seen.add(mid);
            const transport = item.transport === "http" ? "http" : item.transport === "stdio" ? "stdio" : null;
            if (!transport) {
              errors.push(`capabilities.mcpServers[${idx}].transport 仅支持 stdio 或 http`);
              continue;
            }
            if (transport === "stdio") {
              const command = typeof item.command === "string" ? item.command.trim() : "";
              if (!command) {
                errors.push(`capabilities.mcpServers[${idx}].command 不能为空`);
                continue;
              }
              if (!permissions.includes("mcp:stdio")) {
                warnings.push(`MCP stdio 服务 "${mid}" 建议声明 "mcp:stdio" 权限`);
              }
              mcpServers.push({
                id: mid,
                ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim().slice(0, 80) } : {}),
                ...(typeof item.description === "string" && item.description.trim()
                  ? { description: item.description.trim().slice(0, 300) }
                  : {}),
                transport: "stdio",
                command,
                args: Array.isArray(item.args)
                  ? item.args.filter((x): x is string => typeof x === "string").slice(0, 32)
                  : [],
                env: sanitizeStringRecord(item.env),
              });
            } else {
              const url = typeof item.url === "string" ? item.url.trim() : "";
              if (!isValidHttpUrl(url)) {
                errors.push(`capabilities.mcpServers[${idx}].url 必须是有效的 http/https URL`);
                continue;
              }
              if (!permissions.includes("mcp:http")) {
                warnings.push(`MCP HTTP 服务 "${mid}" 建议声明 "mcp:http" 权限`);
              }
              mcpServers.push({
                id: mid,
                ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim().slice(0, 80) } : {}),
                ...(typeof item.description === "string" && item.description.trim()
                  ? { description: item.description.trim().slice(0, 300) }
                  : {}),
                transport: "http",
                url,
                headers: sanitizeStringRecord(item.headers),
              });
            }
          }
          if (mcpServers.length > 0) capabilities.mcpServers = mcpServers;
        }
      }

      // skills
      if (raw.capabilities.skills !== undefined) {
        if (!Array.isArray(raw.capabilities.skills)) {
          errors.push("capabilities.skills 必须是数组");
        } else {
          const skills: PluginSkillSpec[] = [];
          const seen = new Set<string>();
          for (const [idx, item] of raw.capabilities.skills.entries()) {
            if (!isRecord(item)) {
              errors.push(`capabilities.skills[${idx}] 必须是对象`);
              continue;
            }
            const sid = typeof item.id === "string" ? item.id.trim() : "";
            const file = typeof item.file === "string" ? item.file.trim() : "";
            if (!VALID_ID_RE.test(sid)) {
              errors.push(`capabilities.skills[${idx}].id 格式无效`);
              continue;
            }
            if (seen.has(sid)) {
              errors.push(`capabilities.skills[${idx}].id 重复：${sid}`);
              continue;
            }
            if (!isSafeRelativePath(file)) {
              errors.push(`capabilities.skills[${idx}].file 必须是插件目录内的安全相对路径（禁止绝对路径或 .. 越权）`);
              continue;
            }
            seen.add(sid);
            skills.push({
              id: sid,
              ...(typeof item.title === "string" && item.title.trim() ? { title: item.title.trim().slice(0, 80) } : {}),
              ...(typeof item.description === "string" && item.description.trim()
                ? { description: item.description.trim().slice(0, 300) }
                : {}),
              file: file.replace(/\\/g, "/"),
            });
          }
          if (skills.length > 0) capabilities.skills = skills;
        }
      }

      // hooks
      if (raw.capabilities.hooks !== undefined) {
        if (!Array.isArray(raw.capabilities.hooks)) {
          errors.push("capabilities.hooks 必须是数组");
        } else {
          const hooks: PluginHookSpec[] = [];
          for (const [idx, item] of raw.capabilities.hooks.entries()) {
            if (!isRecord(item)) {
              errors.push(`capabilities.hooks[${idx}] 必须是对象`);
              continue;
            }
            const hName = typeof item.name === "string" ? item.name.trim() : "";
            const phase = typeof item.phase === "string" ? item.phase.trim() : "";
            const command = typeof item.command === "string" ? item.command.trim() : "";
            if (!hName) {
              errors.push(`capabilities.hooks[${idx}].name 不能为空`);
              continue;
            }
            if (!VALID_HOOK_PHASES.has(phase as HookPhase)) {
              errors.push(`capabilities.hooks[${idx}].phase 无效：${phase}`);
              continue;
            }
            if (!command) {
              errors.push(`capabilities.hooks[${idx}].command 不能为空`);
              continue;
            }
            let cwd: string | undefined;
            if (typeof item.cwd === "string" && item.cwd.trim()) {
              if (!isSafeRelativePath(item.cwd.trim())) {
                errors.push(`capabilities.hooks[${idx}].cwd 必须是插件目录内的安全相对路径`);
                continue;
              }
              cwd = item.cwd.trim().replace(/\\/g, "/");
            }
            if (!permissions.includes("exec:hook")) {
              warnings.push(`生命周期 Hook "${hName}" 建议声明 "exec:hook" 权限`);
            }
            const timeoutRaw = Number(item.timeoutMs);
            const timeoutMs = Number.isFinite(timeoutRaw)
              ? Math.max(1000, Math.min(15000, Math.round(timeoutRaw)))
              : 5000;
            hooks.push({
              name: hName.slice(0, 80),
              phase: phase as HookPhase,
              command,
              args: Array.isArray(item.args)
                ? item.args.filter((x): x is string => typeof x === "string").slice(0, 32)
                : [],
              ...(cwd ? { cwd } : {}),
              timeoutMs,
            });
          }
          if (hooks.length > 0) capabilities.hooks = hooks;
        }
      }

      // templates
      if (raw.capabilities.templates !== undefined) {
        if (!Array.isArray(raw.capabilities.templates)) {
          errors.push("capabilities.templates 必须是数组");
        } else {
          const templates: PluginTemplateSpec[] = [];
          for (const [idx, item] of raw.capabilities.templates.entries()) {
            if (!isRecord(item)) {
              errors.push(`capabilities.templates[${idx}] 必须是对象`);
              continue;
            }
            const tName = typeof item.name === "string" ? item.name.trim() : "";
            if (!tName) {
              errors.push(`capabilities.templates[${idx}].name 不能为空`);
              continue;
            }
            const personasRaw = Array.isArray(item.personas) ? item.personas : [];
            const personas = personasRaw
              .filter((p): p is Record<string, unknown> => isRecord(p) && typeof p.name === "string" && p.name.trim().length > 0)
              .slice(0, 12)
              .map((p) => ({
                name: String(p.name).trim().slice(0, 60),
                avatar: typeof p.avatar === "string" && p.avatar.trim() ? p.avatar.trim().slice(0, 8) : "🤖",
                role: typeof p.role === "string" ? p.role.trim().slice(0, 120) : "协作成员",
                ...(typeof p.bio === "string" && p.bio.trim() ? { bio: p.bio.trim().slice(0, 300) } : {}),
                systemPrompt: typeof p.systemPrompt === "string" ? p.systemPrompt.slice(0, 4000) : "",
                ...(typeof p.accentColor === "string" && p.accentColor.trim()
                  ? { accentColor: p.accentColor.trim().slice(0, 24) }
                  : {}),
              }));
            if (personas.length === 0) {
              errors.push(`capabilities.templates[${idx}].personas 至少包含 1 个有效角色`);
              continue;
            }
            const cat =
              typeof item.category === "string" && VALID_TEMPLATE_CATEGORIES.has(item.category)
                ? (item.category as WorkflowTemplateCategory)
                : "custom";
            templates.push({
              name: tName.slice(0, 80),
              ...(typeof item.nameEn === "string" ? { nameEn: item.nameEn.trim().slice(0, 80) } : {}),
              ...(typeof item.description === "string" ? { description: item.description.trim().slice(0, 300) } : {}),
              ...(typeof item.descriptionEn === "string"
                ? { descriptionEn: item.descriptionEn.trim().slice(0, 300) }
                : {}),
              category: cat,
              kind: item.kind === "group" ? "group" : "direct",
              ...(typeof item.icon === "string" ? { icon: item.icon.trim().slice(0, 12) } : {}),
              ...(Array.isArray(item.tags)
                ? { tags: item.tags.filter((t): t is string => typeof t === "string").map((t) => t.trim()).filter(Boolean).slice(0, 12) }
                : {}),
              ...(typeof item.sopName === "string" ? { sopName: item.sopName.trim().slice(0, 80) } : {}),
              ...(typeof item.sopGoal === "string" ? { sopGoal: item.sopGoal.trim().slice(0, 400) } : {}),
              ...(typeof item.kickoffPrompt === "string" ? { kickoffPrompt: item.kickoffPrompt.slice(0, 4000) } : {}),
              personas,
            });
          }
          if (templates.length > 0) capabilities.templates = templates;
        }
      }
    }
  }

  const requiresReview = Boolean(
    permissions.includes("exec:hook") ||
      permissions.includes("mcp:stdio") ||
      (capabilities.hooks && capabilities.hooks.length > 0) ||
      (capabilities.mcpServers && capabilities.mcpServers.some((m) => m.transport === "stdio")),
  );

  if (errors.length > 0) {
    return { ok: false, errors, warnings, requiresReview };
  }

  const manifest: TedcubPluginManifestV1 = {
    manifestVersion: 1,
    id,
    name,
    version,
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
    ...(homepage ? { homepage } : {}),
    ...(icon ? { icon } : {}),
    ...(minTedcubVersion ? { minTedcubVersion } : {}),
    ...(permissions.length > 0 ? { permissions } : {}),
    ...(Object.keys(capabilities).length > 0 ? { capabilities } : {}),
  };

  return { ok: true, manifest, errors: [], warnings, requiresReview };
}

export function getPluginManifestSchemaV1() {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Tedcub Plugin Manifest v1",
    manifestVersion: TEDCUB_PLUGIN_MANIFEST_VERSION,
    acceptedFilenames: [...TEDCUB_PLUGIN_MANIFEST_FILES],
    permissions: [...PLUGIN_PERMISSIONS],
    required: ["manifestVersion", "id", "name", "version"],
    example: {
      manifestVersion: 1,
      id: "acme.release-helper",
      name: "Release Helper",
      version: "1.0.0",
      description: "提供发布检查 Skill 与小队剧本模板的示例本地插件。",
      author: "Your Team",
      icon: "📦",
      permissions: ["templates:read", "templates:write"],
      capabilities: {
        skills: [
          {
            id: "release-checklist",
            title: "发布检查清单",
            description: "发版前类型检查、单测、构建与回滚核对步骤",
            file: "skills/release-checklist.md",
          },
        ],
        templates: [
          {
            name: "发版验收小队",
            description: "发布前快速回归核对与 changelog 生成",
            category: "engineering",
            kind: "group",
            icon: "🚢",
            tags: ["release", "qa"],
            sopGoal: "完成本次发版验证并输出发布说明。",
            kickoffPrompt: "请按发布检查清单核对当前分支状态并汇总风险项。",
            personas: [
              {
                name: "发布官",
                avatar: "🚢",
                role: "发版检查与回滚保障",
                systemPrompt: "负责核对构建产物、版本号、单测结果与回滚预案。",
              },
            ],
          },
        ],
      },
    } satisfies TedcubPluginManifestV1,
  };
}

function copyDirectoryFiltered(srcDir: string, dstDir: string, depth = 0): void {
  if (depth > 8) return;
  fs.mkdirSync(dstDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_COPY_NAMES.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isSymbolicLink()) continue; // never follow symlinks outside source dir
    if (entry.isDirectory()) {
      copyDirectoryFiltered(srcPath, dstPath, depth + 1);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

export class LocalPluginManager {
  readonly registryPath: string;
  readonly pluginsDir: string;
  private plugins = new Map<string, InstalledLocalPlugin>();

  constructor(dataDir: string) {
    this.registryPath = path.join(dataDir, "tedcub-local-plugins.json");
    this.pluginsDir = path.join(dataDir, "local-plugins");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.registryPath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.registryPath, "utf8")) as {
        plugins?: InstalledLocalPlugin[];
      };
      if (!Array.isArray(parsed.plugins)) return;
      for (const item of parsed.plugins) {
        if (item && typeof item.id === "string" && item.manifest && typeof item.dirPath === "string") {
          this.plugins.set(item.id, item);
        }
      }
    } catch {
      this.plugins.clear();
    }
  }

  private save(): void {
    writeJsonAtomic(this.registryPath, {
      version: 1,
      updatedAt: new Date().toISOString(),
      plugins: this.list(),
    });
  }

  list(): InstalledLocalPlugin[] {
    return Array.from(this.plugins.values()).sort((a, b) => a.id.localeCompare(b.id));
  }

  get(id: string): InstalledLocalPlugin | null {
    return this.plugins.get(id) ?? null;
  }

  private findManifestPath(dirPath: string): string | null {
    for (const fileName of TEDCUB_PLUGIN_MANIFEST_FILES) {
      const candidate = path.join(dirPath, fileName);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return null;
  }

  validateDirectory(rawDirPath: string): ManifestValidationResult & {
    dirPath?: string;
    manifestPath?: string;
    missingFiles?: string[];
  } {
    const trimmed = String(rawDirPath || "").trim();
    if (!trimmed) {
      return { ok: false, errors: ["请提供本地插件目录路径"], warnings: [], requiresReview: false };
    }
    const resolved = path.resolve(trimmed);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return {
        ok: false,
        errors: [`目录不存在或不可访问：${resolved}`],
        warnings: [],
        requiresReview: false,
      };
    }
    const manifestPath = this.findManifestPath(resolved);
    if (!manifestPath) {
      return {
        ok: false,
        errors: [`未在目录中找到 ${TEDCUB_PLUGIN_MANIFEST_FILES.join(" 或 ")}`],
        warnings: [],
        requiresReview: false,
        dirPath: resolved,
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch (err) {
      return {
        ok: false,
        errors: [`Manifest JSON 解析失败：${(err as Error).message}`],
        warnings: [],
        requiresReview: false,
        dirPath: resolved,
        manifestPath,
      };
    }
    const validation = validatePluginManifest(parsed);
    const missingFiles: string[] = [];
    if (validation.ok && validation.manifest?.capabilities?.skills) {
      for (const skill of validation.manifest.capabilities.skills) {
        const abs = path.resolve(resolved, skill.file);
        if (!isPathInsideDir(resolved, abs) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          missingFiles.push(skill.file);
        }
      }
      if (missingFiles.length > 0) {
        validation.warnings.push(`以下 Skill 文件在目录中未找到：${missingFiles.join(", ")}`);
      }
    }
    return {
      ...validation,
      dirPath: resolved,
      manifestPath,
      ...(missingFiles.length > 0 ? { missingFiles } : {}),
    };
  }

  installFromPath(
    rawDirPath: string,
    options?: { enableIfSafe?: boolean },
  ): { plugin: InstalledLocalPlugin; warnings: string[] } {
    const check = this.validateDirectory(rawDirPath);
    if (!check.ok || !check.manifest || !check.dirPath) {
      throw new Error(check.errors.join("；") || "插件 Manifest 校验失败");
    }
    const { manifest } = check;
    const targetDir = path.join(this.pluginsDir, manifest.id);
    if (!isPathInsideDir(this.pluginsDir, targetDir)) {
      throw new Error("非法插件目录目标");
    }

    const tempDir = `${targetDir}.installing.${crypto.randomBytes(4).toString("hex")}`;
    try {
      copyDirectoryFiltered(check.dirPath, tempDir);
      // Ensure canonical tedcub-plugin.json exists inside managed copy
      fs.writeFileSync(
        path.join(tempDir, "tedcub-plugin.json"),
        JSON.stringify(manifest, null, 2),
        "utf8",
      );
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }
      fs.mkdirSync(this.pluginsDir, { recursive: true });
      fs.renameSync(tempDir, targetDir);
    } catch (err) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      throw err;
    }

    const now = new Date().toISOString();
    const existing = this.plugins.get(manifest.id);
    const defaultEnabled = check.requiresReview
      ? false
      : options?.enableIfSafe !== false;

    const record: InstalledLocalPlugin = {
      id: manifest.id,
      manifest,
      enabled: existing ? (check.requiresReview ? false : existing.enabled) : defaultEnabled,
      installMode: "local-copy",
      sourcePath: check.dirPath,
      dirPath: targetDir,
      installedAt: existing?.installedAt || now,
      updatedAt: now,
      requiresReview: check.requiresReview,
      lastError: null,
    };
    this.plugins.set(record.id, record);
    this.save();
    return { plugin: record, warnings: check.warnings };
  }

  installFromManifest(
    rawManifest: unknown,
    options?: { files?: Record<string, string>; enableIfSafe?: boolean },
  ): { plugin: InstalledLocalPlugin; warnings: string[] } {
    const check = validatePluginManifest(rawManifest);
    if (!check.ok || !check.manifest) {
      throw new Error(check.errors.join("；") || "插件 Manifest 校验失败");
    }
    const { manifest } = check;
    const targetDir = path.join(this.pluginsDir, manifest.id);
    if (!isPathInsideDir(this.pluginsDir, targetDir)) {
      throw new Error("非法插件目录目标");
    }
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(
      path.join(targetDir, "tedcub-plugin.json"),
      JSON.stringify(manifest, null, 2),
      "utf8",
    );

    if (options?.files && isRecord(options.files)) {
      for (const [relPath, content] of Object.entries(options.files)) {
        if (typeof content !== "string" || !isSafeRelativePath(relPath)) continue;
        const abs = path.resolve(targetDir, relPath);
        if (!isPathInsideDir(targetDir, abs)) continue;
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content.slice(0, 200_000), "utf8");
      }
    }

    const now = new Date().toISOString();
    const existing = this.plugins.get(manifest.id);
    const defaultEnabled = check.requiresReview ? false : options?.enableIfSafe !== false;
    const record: InstalledLocalPlugin = {
      id: manifest.id,
      manifest,
      enabled: existing ? (check.requiresReview ? false : existing.enabled) : defaultEnabled,
      installMode: "inline",
      dirPath: targetDir,
      installedAt: existing?.installedAt || now,
      updatedAt: now,
      requiresReview: check.requiresReview,
      lastError: null,
    };
    this.plugins.set(record.id, record);
    this.save();
    return { plugin: record, warnings: check.warnings };
  }

  setEnabled(id: string, enabled: boolean): InstalledLocalPlugin {
    const existing = this.plugins.get(id);
    if (!existing) throw new Error("本地插件不存在");
    existing.enabled = Boolean(enabled);
    existing.updatedAt = new Date().toISOString();
    this.save();
    return existing;
  }

  reload(id: string): { plugin: InstalledLocalPlugin; warnings: string[] } {
    const existing = this.plugins.get(id);
    if (!existing) throw new Error("本地插件不存在");
    const targetDir = existing.sourcePath && fs.existsSync(existing.sourcePath)
      ? existing.sourcePath
      : existing.dirPath;

    if (existing.installMode === "local-copy" && existing.sourcePath && fs.existsSync(existing.sourcePath)) {
      return this.installFromPath(existing.sourcePath, { enableIfSafe: existing.enabled });
    }

    const check = this.validateDirectory(targetDir);
    if (!check.ok || !check.manifest) {
      existing.lastError = check.errors.join("；");
      existing.updatedAt = new Date().toISOString();
      this.save();
      throw new Error(existing.lastError || "重新加载失败");
    }
    if (check.manifest.id !== existing.id) {
      throw new Error(`重新加载后插件 id 不一致：${check.manifest.id} != ${existing.id}`);
    }
    existing.manifest = check.manifest;
    existing.requiresReview = check.requiresReview;
    existing.lastError = null;
    existing.updatedAt = new Date().toISOString();
    this.save();
    return { plugin: existing, warnings: check.warnings };
  }

  uninstall(id: string): boolean {
    const existing = this.plugins.get(id);
    if (!existing) return false;
    this.plugins.delete(id);
    if (isPathInsideDir(this.pluginsDir, existing.dirPath) && fs.existsSync(existing.dirPath)) {
      fs.rmSync(existing.dirPath, { recursive: true, force: true });
    }
    this.save();
    return true;
  }

  readSkillContent(pluginId: string, skillId: string): {
    skill: PluginSkillSpec;
    absPath: string;
    content: string;
  } {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) throw new Error("本地插件不存在");
    const skill = plugin.manifest.capabilities?.skills?.find((s) => s.id === skillId);
    if (!skill) throw new Error("Skill 不存在");
    const absPath = path.resolve(plugin.dirPath, skill.file);
    if (!isPathInsideDir(plugin.dirPath, absPath)) {
      throw new Error("Skill 路径越权，已拦截");
    }
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      throw new Error(`Skill 文件不存在：${skill.file}`);
    }
    const content = fs.readFileSync(absPath, "utf8");
    return { skill, absPath, content };
  }

  syncTemplatesToStore(pluginId: string, templateStore: TemplateStore): {
    createdCount: number;
    skippedCount: number;
    createdIds: string[];
  } {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) throw new Error("本地插件不存在");
    const templates = plugin.manifest.capabilities?.templates || [];
    const existingNames = new Set(templateStore.list().map((t) => t.name.trim().toLowerCase()));
    const createdIds: string[] = [];
    let skippedCount = 0;

    for (const tpl of templates) {
      if (existingNames.has(tpl.name.trim().toLowerCase())) {
        skippedCount += 1;
        continue;
      }
      const created = templateStore.create({
        name: tpl.name,
        nameEn: tpl.nameEn,
        description: tpl.description,
        descriptionEn: tpl.descriptionEn,
        category: tpl.category || "custom",
        kind: tpl.kind || "direct",
        icon: tpl.icon || plugin.manifest.icon || "🧩",
        tags: Array.from(new Set([...(tpl.tags || []), `plugin:${plugin.id}`])),
        sopName: tpl.sopName,
        sopGoal: tpl.sopGoal,
        kickoffPrompt: tpl.kickoffPrompt,
        personas: tpl.personas,
      });
      existingNames.add(tpl.name.trim().toLowerCase());
      createdIds.push(created.id);
    }

    return { createdCount: createdIds.length, skippedCount, createdIds };
  }

  async installFromGitUrl(
    repoUrl: string,
    opts?: { enableIfSafe?: boolean; ref?: string },
  ): Promise<{
    plugin: InstalledLocalPlugin;
    warnings: string[];
    permissionDiff: PluginPermissionDiff;
    previousVersion?: string;
  }> {
    if (!isAllowedPluginGitUrl(repoUrl)) {
      throw new Error("仅支持公网且不含内嵌凭证的 https:// Git 仓库地址");
    }
    // Async DNS resolution guard prevents DNS-rebinding & private-IP domains.
    await assertSafePublicHttpUrl(repoUrl.trim(), { allowLoopback: false });
    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-plugin-git-"));
    try {
      const cloneArgs = [
        "-c",
        "protocol.file.allow=never",
        "-c",
        "http.followRedirects=false",
        "clone",
        "--depth",
        "1",
      ];
      const safeRef = typeof opts?.ref === "string" ? opts.ref.trim() : "";
      if (safeRef && /^[a-zA-Z0-9._/-]{1,80}$/.test(safeRef) && !safeRef.startsWith("-")) {
        cloneArgs.push("--branch", safeRef);
      }
      cloneArgs.push("--", repoUrl.trim(), stagingDir);
      await new Promise<void>((resolve, reject) => {
        execFile(
          "git",
          cloneArgs,
          {
            timeout: 30_000,
            maxBuffer: 512 * 1024,
            env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
          },
          (err, _out, stderr) => {
            if (err) reject(new Error(`Git 克隆失败：${(stderr || err.message || "").trim().slice(0, 240)}`));
            else resolve();
          },
        );
      });

      const validation = this.validateDirectory(stagingDir);
      if (!validation.ok || !validation.manifest) {
        throw new Error(`插件清单校验失败：${validation.errors.join("；")}`);
      }
      const existing = this.plugins.get(validation.manifest.id);
      const permissionDiff = computePluginPermissionDiff(
        existing?.manifest.permissions || [],
        validation.manifest.permissions || [],
      );
      const installed = this.installFromPath(stagingDir, {
        enableIfSafe: (opts?.enableIfSafe !== false) && !permissionDiff.escalated,
      });
      return {
        ...installed,
        permissionDiff,
        ...(existing ? { previousVersion: existing.manifest.version } : {}),
      };
    } finally {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup failure
      }
    }
  }

  getActiveContributions(): LocalPluginContributionSummary {
    const summary: LocalPluginContributionSummary = {
      mcpServers: [],
      skills: [],
      hooks: [],
      templates: [],
    };
    for (const plugin of this.plugins.values()) {
      if (!plugin.enabled) continue;
      const caps = plugin.manifest.capabilities;
      if (!caps) continue;
      for (const m of caps.mcpServers || []) {
        summary.mcpServers.push({ ...m, pluginId: plugin.id, pluginName: plugin.manifest.name });
      }
      for (const s of caps.skills || []) {
        const absPath = path.resolve(plugin.dirPath, s.file);
        if (isPathInsideDir(plugin.dirPath, absPath)) {
          summary.skills.push({ ...s, pluginId: plugin.id, pluginName: plugin.manifest.name, absPath });
        }
      }
      for (const h of caps.hooks || []) {
        summary.hooks.push({ ...h, pluginId: plugin.id, pluginName: plugin.manifest.name });
      }
      for (const t of caps.templates || []) {
        summary.templates.push({ ...t, pluginId: plugin.id, pluginName: plugin.manifest.name });
      }
    }
    return summary;
  }
}
