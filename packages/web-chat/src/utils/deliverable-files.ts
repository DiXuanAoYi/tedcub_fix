/**
 * 「交付成果」判定：与 ChatStage 消息底部交付成果条保持同一口径。
 * 落盘或生成的 svg / html / 图片 / 视频（或正文里的 ```svg / ```html 代码块）均算交付成果，
 * 不再依赖回复正文里手写的 `### 交付成果` 标题（该手写块已废弃，由系统自动成果条取代）。
 */
const DELIVERABLE_EXT_RE = /\.(svg|html?|png|jpe?g|webp|gif|avif|mp4|mov|webm|m4v|mkv|avi|ogv)$/i;

export function isDeliverablePath(path: unknown): boolean {
  const clean = String(path || "").replace(/\\/g, "/").split(/[?#]/)[0].trim();
  if (!clean) return false;
  return DELIVERABLE_EXT_RE.test(clean);
}

type MutationLike = { path?: unknown } | null | undefined;

export function hasDeliverableMutation(fileMutations: MutationLike[] | null | undefined): boolean {
  if (!Array.isArray(fileMutations)) return false;
  return fileMutations.some((m) => isDeliverablePath((m as { path?: unknown } | null)?.path));
}

/** 正文里是否有 ```svg / ```html / ```htm 内联可视化代码块（ChatStage 会为其生成虚拟成品卡片）。 */
export function hasInlineVisualBlock(content: string | null | undefined): boolean {
  return /```(?:svg|html|htm)\b/i.test(String(content || ""));
}
