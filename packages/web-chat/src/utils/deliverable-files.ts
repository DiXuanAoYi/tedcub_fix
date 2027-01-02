/**
 * 「交付成果」判定：与 ChatStage 消息底部交付成果条保持同一口径。
 * 落盘或生成的 svg / html / 图片 / 视频 / 3D 模型（或正文里的 ```svg / ```html 代码块）均算交付成果，
 * 不再依赖回复正文里手写的 `### 交付成果` 标题（该手写块已废弃，由系统自动成果条取代）。
 */
const DELIVERABLE_EXT_RE = /\.(svg|html?|png|jpe?g|webp|gif|avif|mp4|mov|webm|m4v|mkv|avi|ogv|glb|gltf|obj|stl|ply|off)$/i;

/**
 * 识别属于「用户输入参考图 / 中间裁剪探测图 / 审计目录 / 临时缓存」的非交付路径，
 * 避免工具步骤日志把参考图、目录列举里的旧项目文件或中间裁切图误当成当前任务的交付成果。
 */
const NOISE_DIR_RE = /(?:^|\/)(?:downloads|uploads|_ref|audit|__pycache__|\.cache|temp|tmp)\//i;
const NOISE_FILE_RE = /^(?:ref_|crop_|tmp_|_probe|probe_|微信图片_|wechatimg|screenshot|clipboard)/i;

export function isNonDeliverableToolPath(path: unknown): boolean {
  const clean = String(path || "").replace(/\\/g, "/").split(/[?#]/)[0].trim();
  if (!clean) return true;
  if (NOISE_DIR_RE.test(clean)) return true;
  const base = clean.split("/").pop() || "";
  if (NOISE_FILE_RE.test(base)) return true;
  return false;
}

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
