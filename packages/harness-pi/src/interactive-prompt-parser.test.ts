import assert from "node:assert/strict";
import test from "node:test";
import {
  detectDanglingInteractivePromptPromise,
  isInteractivePromptToolName,
  normalizeInteractivePromptPayload,
} from "./interactive-prompt-parser.js";

test("detectDanglingInteractivePromptPromise catches real incident texts", () => {
  // Real msg_896c943c tail
  assert.equal(
    detectDanglingInteractivePromptPromise(
      [
        "### 四、建议的演进节奏（最小改动起步）",
        "1. **先在本地拆出通用内核 + Tedcub 预设**",
        "2. **补一个 `SKILL.md` 和说明文档**",
        "",
        "下面两个问题你拍个板，我就可以直接按你的路线拆第一版。",
      ].join("\n"),
    ),
    true,
  );

  // Real msg_460ec3c4 text
  assert.equal(
    detectDanglingInteractivePromptPromise(
      "我的锅，上一条忘把提问卡片发出来了。下面直接补上这两个确认项：",
    ),
    true,
  );

  // Other common dangling closing lines
  assert.equal(detectDanglingInteractivePromptPromise("接下来请你选定本轮推进方向："), true);
  assert.equal(
    detectDanglingInteractivePromptPromise("等你拍板两个关键选择，定下来我就开始动工："),
    true,
  );
  assert.equal(
    detectDanglingInteractivePromptPromise("Please confirm the following 2 questions:"),
    true,
  );
  assert.equal(
    detectDanglingInteractivePromptPromise("Below are the two confirmation options:"),
    true,
  );
});

test("detectDanglingInteractivePromptPromise avoids false positives", () => {
  // Already printed numbered questions in plain text
  assert.equal(
    detectDanglingInteractivePromptPromise(
      [
        "下面两个问题你拍个板：",
        "1. 你想做成插件还是独立 CLI？",
        "2. 要不要放到独立 GitHub 仓库？",
      ].join("\n"),
    ),
    false,
  );

  // Completed / past-tense prose
  assert.equal(
    detectDanglingInteractivePromptPromise("下面两个问题已经修好了。"),
    false,
  );
  assert.equal(
    detectDanglingInteractivePromptPromise("以上两个确认项已补上并完成验证。"),
    false,
  );

  // Code block mentioning a dangling phrase should be ignored
  assert.equal(
    detectDanglingInteractivePromptPromise(
      "示例：\n```\n下面直接补上这两个确认项：\n```\n已说明完毕。",
    ),
    false,
  );

  // Normal plain question or short reply
  assert.equal(detectDanglingInteractivePromptPromise("你觉得这个方案怎么样？"), false);
  assert.equal(detectDanglingInteractivePromptPromise("搞定了，已推送到 origin/main。"), false);
  assert.equal(detectDanglingInteractivePromptPromise(""), false);
});

test("interactive prompt tool name matching & normalization", () => {
  assert.equal(isInteractivePromptToolName("ask_question"), true);
  assert.equal(isInteractivePromptToolName("default_api:ask_question"), true);
  assert.equal(isInteractivePromptToolName("ask_user_question"), true);
  assert.equal(isInteractivePromptToolName("read_file"), false);

  const parsed = normalizeInteractivePromptPayload(
    {
      questions: [
        {
          question: "插件形态选哪种？",
          options: ["(Recommended) 零依赖 CLI 内核 + Skill", "只做 Tedcub 内部 Skill"],
          is_multi_select: false,
        },
      ],
    },
    "agy-acp",
  );
  assert.ok(parsed);
  assert.equal(parsed.questions.length, 1);
  assert.equal(parsed.questions[0].options[0].recommended, true);
});
