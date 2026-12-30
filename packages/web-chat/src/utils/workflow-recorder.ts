export type RecordedBrowserActionKind = "navigate" | "click" | "input" | "extract" | "wait";

export interface RecordedBrowserStep {
  id: string;
  kind: RecordedBrowserActionKind;
  timestamp: number;
  url?: string;
  selector?: string;
  label?: string;
  value?: string;
}

export interface CompiledWorkflowNode {
  id: string;
  type: "trigger" | "agent" | "tool" | "condition" | "output";
  label: string;
  x: number;
  y: number;
  config: Record<string, unknown>;
}

export interface CompiledWorkflowEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
}

export interface CompiledWorkflowDraft {
  name: string;
  description: string;
  category: string;
  nodes: CompiledWorkflowNode[];
  edges: CompiledWorkflowEdge[];
}

export function sanitizeRecordedSteps(steps: RecordedBrowserStep[]): RecordedBrowserStep[] {
  const out: RecordedBrowserStep[] = [];
  for (const step of steps) {
    const prev = out[out.length - 1];
    // Coalesce consecutive navigations to the exact same URL
    if (prev && prev.kind === "navigate" && step.kind === "navigate" && prev.url === step.url) {
      continue;
    }
    // Coalesce consecutive inputs on the same selector (keep latest typed value)
    if (
      prev &&
      prev.kind === "input" &&
      step.kind === "input" &&
      prev.selector &&
      prev.selector === step.selector
    ) {
      out[out.length - 1] = step;
      continue;
    }
    out.push(step);
  }
  return out;
}

export function compileRecordedStepsToWorkflow(
  name: string,
  rawSteps: RecordedBrowserStep[],
): CompiledWorkflowDraft {
  const steps = sanitizeRecordedSteps(rawSteps);
  const nodes: CompiledWorkflowNode[] = [];
  const edges: CompiledWorkflowEdge[] = [];

  const startId = "node-trigger-start";
  nodes.push({
    id: startId,
    type: "trigger",
    label: "浏览器录制触发",
    x: 80,
    y: 160,
    config: { source: "browser-recorder", stepCount: steps.length },
  });

  let prevId = startId;
  steps.forEach((step, idx) => {
    const id = `node-rec-${idx + 1}`;
    const col = (idx + 1) % 4;
    const row = Math.floor((idx + 1) / 4);
    const x = 80 + col * 260;
    const y = 160 + row * 170;

    let label = step.label || "";
    let prompt = "";
    if (step.kind === "navigate") {
      label = label || `打开网页 ${step.url || ""}`.slice(0, 36);
      prompt = `在内置浏览器中打开目标页面：${step.url || ""}`;
    } else if (step.kind === "click") {
      label = label || `点击 ${step.selector || "元素"}`.slice(0, 36);
      prompt = `在当前页面点击元素 (${step.selector || step.label || "target"})`;
    } else if (step.kind === "input") {
      label = label || `输入文本 ${step.selector || ""}`.slice(0, 36);
      prompt = `向元素 (${step.selector || "input"}) 填入参数：{{param_${idx + 1}}}（录制默认值：${step.value || ""}）`;
    } else if (step.kind === "extract") {
      label = label || `提取内容 ${step.selector || "正文"}`.slice(0, 36);
      prompt = `提取页面元素 (${step.selector || "body"}) 的结构化数据并输出 JSON`;
    } else {
      label = label || "等待页面就绪";
      prompt = "等待页面网络空闲及关键元素渲染完成";
    }

    nodes.push({
      id,
      type: step.kind === "extract" ? "agent" : "tool",
      label,
      x,
      y,
      config: {
        actionKind: step.kind,
        url: step.url || "",
        selector: step.selector || "",
        defaultValue: step.value || "",
        prompt,
      },
    });
    edges.push({
      id: `edge-${prevId}-${id}`,
      source: prevId,
      target: id,
    });
    prevId = id;
  });

  const endId = "node-output-end";
  const endIdx = steps.length + 1;
  nodes.push({
    id: endId,
    type: "output",
    label: "汇总与输出",
    x: 80 + (endIdx % 4) * 260,
    y: 160 + Math.floor(endIdx / 4) * 170,
    config: { format: "markdown" },
  });
  edges.push({
    id: `edge-${prevId}-${endId}`,
    source: prevId,
    target: endId,
  });

  return {
    name: name.trim() || "浏览器录制剧本",
    description: `由内置浏览器动作录制器自动生成（共 ${steps.length} 个交互步骤）`,
    category: "browser-recorded",
    nodes,
    edges,
  };
}
