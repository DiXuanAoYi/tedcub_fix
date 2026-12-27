import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./json-store.js";

export type InboundTriggerTargetKind = "room" | "workflow";

export interface InboundTriggerRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Must be explicitly enabled for non-loopback (external/LAN) webhook callers. Loopback always works. */
  exposeToNetwork?: boolean;
  secret: string;
  targetKind: InboundTriggerTargetKind;
  roomId?: string;
  workflowId?: string;
  promptTemplate: string;
  createdAt: string;
  updatedAt: string;
  lastTriggeredAt?: string;
  triggerCount: number;
}

export interface PublicInboundTriggerRule extends Omit<InboundTriggerRule, "secret"> {
  hasSecret: boolean;
  secretPreview: string;
}

export function signInboundPayload(secret: string, rawBody: string): string {
  const digest = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  return `sha256=${digest}`;
}

export function verifyInboundSignature(secret: string, rawBody: string, headerValue: string | undefined): boolean {
  if (!secret || !headerValue) return false;
  const trimmed = headerValue.trim();
  if (!trimmed) return false;
  const expected = signInboundPayload(secret, rawBody);
  const a = Buffer.from(trimmed, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function renderInboundPromptTemplate(
  template: string,
  ctx: { event: string; source: string; payloadText: string },
): string {
  const base =
    template.trim() ||
    "收到外部入站事件（{{event}} / 来源：{{source}}），请分析并按当前规则处理：\n\n```json\n{{payload}}\n```";
  const clippedPayload =
    ctx.payloadText.length > 12_000 ? `${ctx.payloadText.slice(0, 12_000)}\n…(truncated)` : ctx.payloadText;
  return base
    .replace(/\{\{\s*event\s*\}\}/gi, ctx.event || "webhook")
    .replace(/\{\{\s*source\s*\}\}/gi, ctx.source || "external")
    .replace(/\{\{\s*payload\s*\}\}/gi, clippedPayload);
}

export class InboundTriggerStore {
  readonly filePath: string;
  private rules: InboundTriggerRule[] = [];

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "tedcub-inbound-triggers.json");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as {
        rules?: InboundTriggerRule[];
      };
      this.rules = Array.isArray(parsed?.rules) ? parsed.rules : [];
    } catch {
      this.rules = [];
    }
  }

  private save(): void {
    writeJsonAtomic(this.filePath, { version: 1, rules: this.rules });
  }

  private toPublic(rule: InboundTriggerRule): PublicInboundTriggerRule {
    const { secret, ...rest } = rule;
    const preview = secret.length >= 8 ? `${secret.slice(0, 4)}…${secret.slice(-4)}` : "****";
    return {
      ...rest,
      hasSecret: Boolean(secret),
      secretPreview: preview,
    };
  }

  list(): PublicInboundTriggerRule[] {
    return this.rules.map((r) => this.toPublic(r));
  }

  getById(id: string): InboundTriggerRule | undefined {
    return this.rules.find((r) => r.id === id.trim());
  }

  create(input: {
    name: string;
    targetKind: InboundTriggerTargetKind;
    roomId?: string;
    workflowId?: string;
    promptTemplate?: string;
    secret?: string;
    enabled?: boolean;
    exposeToNetwork?: boolean;
  }): { trigger: PublicInboundTriggerRule; secret: string } {
    const name = input.name.trim().slice(0, 80);
    if (!name) throw new Error("触发器名称不能为空");
    const targetKind: InboundTriggerTargetKind = input.targetKind === "workflow" ? "workflow" : "room";
    const roomId = input.roomId?.trim() || undefined;
    const workflowId = input.workflowId?.trim() || undefined;
    if (targetKind === "room" && !roomId) throw new Error("必须指定目标房间 roomId");
    if (targetKind === "workflow" && !workflowId) throw new Error("必须指定目标剧本 workflowId");

    const secret =
      typeof input.secret === "string" && input.secret.trim().length >= 12
        ? input.secret.trim()
        : `tcin_${crypto.randomBytes(20).toString("hex")}`;
    const now = new Date().toISOString();
    const rule: InboundTriggerRule = {
      id: `trg_${crypto.randomBytes(6).toString("hex")}`,
      name,
      enabled: input.enabled !== false,
      exposeToNetwork: input.exposeToNetwork === true,
      secret,
      targetKind,
      ...(roomId ? { roomId } : {}),
      ...(workflowId ? { workflowId } : {}),
      promptTemplate:
        (input.promptTemplate || "").trim().slice(0, 4000) ||
        "收到外部事件 {{event}}（{{source}}），请自动分析并给出处理方案：\n\n```json\n{{payload}}\n```",
      createdAt: now,
      updatedAt: now,
      triggerCount: 0,
    };
    this.rules.unshift(rule);
    this.save();
    return { trigger: this.toPublic(rule), secret };
  }

  update(
    id: string,
    patch: {
      name?: string;
      enabled?: boolean;
      exposeToNetwork?: boolean;
      targetKind?: InboundTriggerTargetKind;
      roomId?: string;
      workflowId?: string;
      promptTemplate?: string;
    },
  ): PublicInboundTriggerRule {
    const idx = this.rules.findIndex((r) => r.id === id.trim());
    if (idx === -1) throw new Error("入站触发器不存在");
    const cur = this.rules[idx];
    const next: InboundTriggerRule = {
      ...cur,
      name: patch.name !== undefined ? patch.name.trim().slice(0, 80) || cur.name : cur.name,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
      exposeToNetwork:
        patch.exposeToNetwork !== undefined
          ? Boolean(patch.exposeToNetwork)
          : cur.exposeToNetwork === true,
      targetKind: patch.targetKind === "workflow" || patch.targetKind === "room" ? patch.targetKind : cur.targetKind,
      roomId: patch.roomId !== undefined ? patch.roomId.trim() || undefined : cur.roomId,
      workflowId: patch.workflowId !== undefined ? patch.workflowId.trim() || undefined : cur.workflowId,
      promptTemplate:
        patch.promptTemplate !== undefined
          ? patch.promptTemplate.trim().slice(0, 4000)
          : cur.promptTemplate,
      updatedAt: new Date().toISOString(),
    };
    this.rules[idx] = next;
    this.save();
    return this.toPublic(next);
  }

  delete(id: string): boolean {
    const before = this.rules.length;
    this.rules = this.rules.filter((r) => r.id !== id.trim());
    if (this.rules.length === before) return false;
    this.save();
    return true;
  }

  recordTriggered(id: string): void {
    const rule = this.rules.find((r) => r.id === id.trim());
    if (!rule) return;
    rule.triggerCount = (rule.triggerCount || 0) + 1;
    rule.lastTriggeredAt = new Date().toISOString();
    this.save();
  }
}
