/**
 * 「回复后推荐下一步」纯逻辑：构造给模型的提示词 + 解析模型返回的 3 条推荐。
 * 与 engine.suggestNextSteps / 前端兜底模板解耦，便于单测。
 */

export interface NextStepSuggestionItem {
  id: string;
  label: string;
  prompt: string;
}

export interface NextStepPromptInput {
  /** 本轮助手回复摘要（截断后传入） */
  summary: string;
  /** 用户刚才的提问（可选） */
  userPrompt?: string;
  /** 本轮改动/涉及的文件名（可选） */
  files?: string[];
  isEn?: boolean;
}

const MAX_SUMMARY_CHARS = 1500;
const SUMMARY_HEAD_CHARS = 400;
const SUMMARY_TAIL_CHARS = 1100;
const MAX_USER_PROMPT_CHARS = 400;
const MAX_FILES = 8;
const MAX_LABEL_CHARS = 40;
const MAX_PROMPT_CHARS = 400;
export const MAX_NEXT_STEP_ITEMS = 3;
export const MIN_AUTO_SUMMARY_CHARS = 120;

const TRIVIAL_REPLY_RE =
  /^(好的|收到|明白|了解|行|可以|没问题|谢谢|不客气|已?完成|已?保存|已?更新|已?创建|已?删除|ok|okay|done|got it|sure|thanks|thank you|yes|no|yep|nope)[\s!！。.，,]*$/i;

/**
 * 截断回复正文：超长时保留头（目标/结论开头）+ 尾（总结/下一步线索），比单纯取末尾更省且更准。
 */
export function sliceHeadTail(
  text: string,
  headChars = SUMMARY_HEAD_CHARS,
  tailChars = SUMMARY_TAIL_CHARS,
): string {
  const s = String(text || "").trim();
  const limit = headChars + tailChars;
  if (s.length <= limit) return s;
  const marker = "\n...\n";
  const effectiveHead = Math.max(0, headChars);
  const effectiveTail = Math.max(0, tailChars - marker.length);
  return `${s.slice(0, effectiveHead).trimEnd()}${marker}${s.slice(s.length - effectiveTail).trimStart()}`;
}

/**
 * 自动模式下跳过不值得调模型的回复：纯寒暄/确认或去空白后不足 120 字符。
 * 手动点击「智能」按钮时不受此门槛限制。
 */
export function shouldSkipAutoNextSteps(summary: string): boolean {
  const compact = String(summary || "").replace(/\s+/g, "").trim();
  if (!compact) return true;
  if (TRIVIAL_REPLY_RE.test(String(summary || "").trim())) return true;
  return compact.length < MIN_AUTO_SUMMARY_CHARS;
}

export function buildNextStepPrompts(input: NextStepPromptInput): {
  systemPrompt: string;
  userPrompt: string;
} {
  const isEn = Boolean(input.isEn);
  const files = (input.files || [])
    .map((f) => String(f || "").trim())
    .filter(Boolean)
    .slice(0, MAX_FILES);
  const summary = sliceHeadTail(String(input.summary || ""), SUMMARY_HEAD_CHARS, SUMMARY_TAIL_CHARS);
  const userPrompt = String(input.userPrompt || "").trim().slice(0, MAX_USER_PROMPT_CHARS);

  const systemPrompt = isEn
    ? [
        "Output ONLY a JSON array of 3 complementary next-step actions (no prose, no code fence). Each object has only: label (2-5 words, optional leading emoji, no trailing punctuation) and prompt (executable next user message reusing real file names/commands/facts from the reply).",
        "Cover: #1 verify/review, #2 execute next step, #3 gaps/follow-up. Never invent facts. Match the reply language.",
      ].join("\n")
    : [
        "只输出包含 3 个互补对象的 JSON 数组（无解释、无代码块围栏），每个对象只含 label（2~10字短标签，可带1个emoji，无末尾标点）和 prompt（具体可执行指令，优先带回复里的真实文件名/路径/命令）。",
        "分工：#1 验证/复查，#2 推进/落地，#3 补缺/延伸。严禁编造事实，与回复语言一致。",
      ].join("\n");

  const sections: string[] = [];
  if (userPrompt) sections.push(`Q: ${userPrompt}`);
  sections.push(`A:\n"""\n${summary}\n"""`);
  if (files.length > 0) sections.push(`Files: ${files.join(", ")}`);
  sections.push(isEn ? "JSON array:" : "JSON 数组：");

  return { systemPrompt, userPrompt: sections.join("\n\n") };
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * 容错解析模型输出：剥离 ```json 围栏、截取首个 [ … ] 片段、兼容 { items / suggestions } 包装。
 * 返回规范化后的条目（1~3 条），空数组表示无法使用。
 */
export function parseNextStepSuggestions(rawText: string): NextStepSuggestionItem[] {
  let text = String(rawText || "").trim();
  if (!text) return [];
  const fence = text.match(/^```(?:json|JSON)?\s*([\s\S]*?)\s*```$/);
  if (fence) text = fence[1].trim();

  let data = tryParseJson(text);
  if (data === null) {
    const start = text.indexOf("[");
    const end = text.lastIndexOf("]");
    if (start >= 0 && end > start) data = tryParseJson(text.slice(start, end + 1));
  }

  let list: unknown[] = [];
  if (Array.isArray(data)) {
    list = data;
  } else if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    const arr = obj.items ?? obj.suggestions ?? obj.nextSteps ?? obj.next_steps;
    if (Array.isArray(arr)) list = arr;
  }
  if (list.length === 0) return [];

  const out: NextStepSuggestionItem[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const labelRaw =
      typeof rec.label === "string" ? rec.label : typeof rec.title === "string" ? rec.title : "";
    const promptRaw =
      typeof rec.prompt === "string"
        ? rec.prompt
        : typeof rec.text === "string"
          ? rec.text
          : typeof rec.instruction === "string"
            ? rec.instruction
            : "";
    const label = labelRaw.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_CHARS);
    const prompt = promptRaw.replace(/\r?\n+/g, " ").trim().slice(0, MAX_PROMPT_CHARS);
    if (!label || !prompt) continue;
    const key = prompt.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: `smart-${out.length + 1}`, label, prompt });
    if (out.length >= MAX_NEXT_STEP_ITEMS) break;
  }
  return out;
}
