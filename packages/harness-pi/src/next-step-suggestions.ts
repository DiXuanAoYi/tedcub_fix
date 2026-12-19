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

const MAX_SUMMARY_CHARS = 4000;
const MAX_USER_PROMPT_CHARS = 1200;
const MAX_FILES = 12;
const MAX_LABEL_CHARS = 40;
const MAX_PROMPT_CHARS = 400;
export const MAX_NEXT_STEP_ITEMS = 3;

export function buildNextStepPrompts(input: NextStepPromptInput): {
  systemPrompt: string;
  userPrompt: string;
} {
  const isEn = Boolean(input.isEn);
  const files = (input.files || [])
    .map((f) => String(f || "").trim())
    .filter(Boolean)
    .slice(0, MAX_FILES);
  const summary = String(input.summary || "").trim().slice(-MAX_SUMMARY_CHARS);
  const userPrompt = String(input.userPrompt || "").trim().slice(-MAX_USER_PROMPT_CHARS);

  const systemPrompt = isEn
    ? [
        "You generate 3 next-step quick actions for a chat assistant, based on the user's last request and the assistant's latest reply.",
        "Hard rules:",
        "1. Output ONLY a JSON array. No explanations, no prose, no Markdown code fences.",
        "2. The array has exactly 3 objects, each with only two string fields: label and prompt.",
        "   - label: 2-5 words, may start with one fitting emoji, no trailing punctuation.",
        "   - prompt: the full instruction sent as the user's next message; make it concrete and executable, reusing real file names / paths / commands / numbers from the reply.",
        "3. The 3 actions must be complementary, never paraphrases of each other: #1 verify/review the result, #2 continue or implement the next step, #3 cover gaps or a sensible follow-up.",
        "4. Stay strictly grounded in the reply above; never invent facts. Match the reply's language.",
      ].join("\n")
    : [
        "你是对话助手的「下一步推荐」生成器：根据用户刚才的提问和助手刚给出的回复，产出 3 条用户最可能想点的下一步快捷指令。",
        "硬性规则：",
        "1. 只输出一个 JSON 数组，不要任何解释、前言、Markdown 代码块围栏或多余文字。",
        "2. 数组恰好 3 个对象，每个对象只含 label 与 prompt 两个字符串字段：",
        "   - label：2~10 个汉字的短标签，可带 1 个贴切 emoji，不要标点和句号；",
        "   - prompt：点击后会直接当作下一条用户消息发送的完整指令，具体、可执行，优先带上回复里出现的真实文件名/路径/命令/数字，不要泛泛而谈。",
        "3. 三条推荐要互补、不要同义改写：第 1 条偏向验证/复查本轮结果，第 2 条偏向继续推进/落地下一步，第 3 条偏向查漏补缺或合理延伸。",
        "4. 严格基于上面的回复内容，不得编造回复里没提到的事实；与用户语言保持一致（中文回复用中文推荐）。",
      ].join("\n");

  const sections: string[] = [];
  if (userPrompt) sections.push(`【用户刚才的提问】\n${userPrompt}`);
  sections.push(`【助手本轮回复】\n"""\n${summary}\n"""`);
  if (files.length > 0) sections.push(`【本轮改动/涉及的文件】\n${files.join("、")}`);
  sections.push(isEn ? "Output ONLY the JSON array of 3 objects now:" : "现在只输出包含 3 个对象的 JSON 数组：");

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
