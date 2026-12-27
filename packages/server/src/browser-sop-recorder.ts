import { detectHighRiskBrowserBoundary } from "./builtin-browser-hub.js";
import {
  autoLayoutWorkflow,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowPlaybook,
} from "./workflow-studio-store.js";

export interface RecordedBrowserAction {
  kind: "navigate" | "click" | "input" | "select" | "submit";
  url: string;
  selector?: string;
  label?: string;
  value?: string;
  timestamp: number;
}

/**
 * Injects a lightweight semantic DOM action recorder into the built-in browser.
 * Captures ARIA / data-testid / name / text semantics (never brittle raw coordinates)
 * and redacts password inputs before leaving the page.
 */
export function buildBrowserRecorderStartScript(): string {
  return `(function(){
    if (window.__tedcubRecorder && window.__tedcubRecorder.active) {
      return { ok: true, alreadyActive: true, count: (window.__tedcubRecorder.events || []).length };
    }
    var events = [{ kind: 'navigate', url: String(location.href || ''), label: document.title || location.href, timestamp: Date.now() }];
    function buildSelector(el) {
      if (!el || !el.tagName) return '';
      var testId = el.getAttribute && el.getAttribute('data-testid');
      if (testId) return '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
      if (el.id) return '#' + el.id;
      var aria = el.getAttribute && el.getAttribute('aria-label');
      if (aria) return el.tagName.toLowerCase() + '[aria-label="' + aria.slice(0, 60).replace(/"/g, '\\\\"') + '"]';
      var name = el.getAttribute && el.getAttribute('name');
      if (name) return el.tagName.toLowerCase() + '[name="' + name.replace(/"/g, '\\\\"') + '"]';
      return el.tagName.toLowerCase();
    }
    function buildLabel(el) {
      if (!el) return '';
      return String((el.getAttribute && el.getAttribute('aria-label')) || el.innerText || (el.getAttribute && el.getAttribute('placeholder')) || el.tagName || '')
        .replace(/\\s+/g, ' ')
        .trim()
        .slice(0, 64);
    }
    function onClick(ev) {
      var el = ev.target && ev.target.closest ? ev.target.closest('a,button,input,textarea,select,[role="button"],[role="link"]') || ev.target : ev.target;
      if (!el) return;
      events.push({ kind: 'click', url: String(location.href || ''), selector: buildSelector(el), label: buildLabel(el), timestamp: Date.now() });
      if (events.length > 80) events.shift();
    }
    function onChange(ev) {
      var el = ev.target;
      if (!el || !el.tagName) return;
      var tag = el.tagName.toLowerCase();
      var type = (el.getAttribute && (el.getAttribute('type') || '')).toLowerCase();
      var val = type === 'password' ? '<password-redacted>' : String(el.value || '').slice(0, 120);
      events.push({
        kind: tag === 'select' ? 'select' : 'input',
        url: String(location.href || ''),
        selector: buildSelector(el),
        label: buildLabel(el),
        value: val,
        timestamp: Date.now(),
      });
      if (events.length > 80) events.shift();
    }
    function onSubmit(ev) {
      var el = ev.target;
      events.push({ kind: 'submit', url: String(location.href || ''), selector: buildSelector(el), label: buildLabel(el) || '提交表单', timestamp: Date.now() });
      if (events.length > 80) events.shift();
    }
    document.addEventListener('click', onClick, true);
    document.addEventListener('change', onChange, true);
    document.addEventListener('submit', onSubmit, true);
    window.__tedcubRecorder = {
      active: true,
      events: events,
      stop: function() {
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('change', onChange, true);
        document.removeEventListener('submit', onSubmit, true);
        window.__tedcubRecorder.active = false;
        return events.slice();
      }
    };
    return { ok: true, count: events.length };
  })()`;
}

export function buildBrowserRecorderStopScript(): string {
  return `(function(){
    if (!window.__tedcubRecorder || typeof window.__tedcubRecorder.stop !== 'function') {
      return { ok: true, events: [] };
    }
    var list = window.__tedcubRecorder.stop();
    return { ok: true, events: list };
  })()`;
}

export interface CompiledRecordedWorkflowSpec {
  name: string;
  description: string;
  category: WorkflowPlaybook["category"];
  icon: string;
  tags: string[];
  sopName: string;
  sopGoal: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  coDrivingGateCount: number;
}

/**
 * Compiles semantic browser demonstration events into an editable Workflow Studio DAG
 * with automatic semi-auto co-driving human confirmation gates on high-risk boundaries.
 */
export function compileRecordedActionsToWorkflow(
  rawName: string,
  actions: RecordedBrowserAction[],
): CompiledRecordedWorkflowSpec {
  const name = (rawName || "浏览器录制剧本").trim().slice(0, 80);
  const cleanActions = actions.filter((a) => a && typeof a.url === "string" && a.kind).slice(0, 40);

  const nodes: WorkflowNode[] = [
    {
      id: "node_trigger",
      kind: "trigger",
      title: "启动录制剧本",
      subtitle: "半自动人机共驾",
      x: 80,
      y: 120,
      accentColor: "#2563eb",
    },
  ];
  const edges: WorkflowEdge[] = [];
  let prevId = "node_trigger";
  let coDrivingGateCount = 0;

  for (let i = 0; i < cleanActions.length; i += 1) {
    const act = cleanActions[i];
    const mappedAction =
      act.kind === "input"
        ? "type"
        : act.kind === "select"
          ? "select_option"
          : act.kind === "submit"
            ? "type"
            : act.kind;

    const boundary = detectHighRiskBrowserBoundary({
      action: mappedAction,
      url: act.url,
      selector: act.selector,
      targetLabel: act.label,
      submit: act.kind === "submit",
      coDrivingMode: "semi-auto",
    });

    if (boundary.kind !== "allow") {
      coDrivingGateCount += 1;
      const gateId = `node_approval_${i + 1}`;
      nodes.push({
        id: gateId,
        kind: "approval",
        title:
          boundary.reason === "login"
            ? "人工登录交接"
            : boundary.reason === "payment"
              ? "人工支付确认"
              : boundary.reason === "captcha" || boundary.reason === "2fa"
                ? "人工安全验证"
                : "人工草稿确认",
        subtitle: boundary.reason || "draft",
        prompt: `${boundary.message || "高影响操作需人工确认"}（目标：${act.label || act.selector || act.url}）`,
        x: 80,
        y: 120,
        accentColor: "#d97706",
      });
      edges.push({ id: `edge_${prevId}_${gateId}`, source: prevId, target: gateId, branch: "default" });
      prevId = gateId;
      // On hard handoff boundaries (login/payment/captcha/2fa), do NOT emit an automated mutating step
      if (boundary.kind === "handoff") continue;
    }

    const stepId = `node_step_${i + 1}`;
    const stepTitle =
      act.kind === "navigate"
        ? `打开 ${act.label || act.url}`.slice(0, 48)
        : act.kind === "input"
          ? `填入 ${act.label || act.selector || "输入框"}`.slice(0, 48)
          : act.kind === "select"
            ? `选择 ${act.label || act.selector || "下拉项"}`.slice(0, 48)
            : act.kind === "submit"
              ? `草稿预填：${act.label || "表单"}`.slice(0, 48)
              : `点击 ${act.label || act.selector || "元素"}`.slice(0, 48);

    const promptLines = [
      `使用内置浏览器工具 (tedcub_builtin_browser) 在半自动共驾模式下执行本步骤：`,
      `- 动作：${act.kind === "submit" ? "prepare_draft（仅填入并高亮，由人工确认提交）" : act.kind}`,
      `- 页面：${act.url}`,
      ...(act.selector ? [`- 语义选择器：${act.selector}`] : []),
      ...(act.label ? [`- 目标标签：${act.label}`] : []),
      ...(act.value && act.value !== "<password-redacted>" ? [`- 示例值：${act.value}`] : []),
    ];

    nodes.push({
      id: stepId,
      kind: "persona_step",
      title: stepTitle,
      subtitle: act.kind,
      personaName: "浏览器共驾专员",
      personaAvatar: "🧭",
      prompt: promptLines.join("\n"),
      x: 80,
      y: 120,
      accentColor: "#0891b2",
    });
    edges.push({ id: `edge_${prevId}_${stepId}`, source: prevId, target: stepId, branch: "default" });
    prevId = stepId;
  }

  const endId = "node_output";
  nodes.push({
    id: endId,
    kind: "output",
    title: "汇总结果并交付",
    subtitle: "完成",
    x: 80,
    y: 120,
    accentColor: "#059669",
  });
  edges.push({ id: `edge_${prevId}_${endId}`, source: prevId, target: endId, branch: "default" });

  const laidOut = autoLayoutWorkflow(nodes, edges);
  return {
    name,
    description: `由内置浏览器示范录制自动编译（共 ${cleanActions.length} 步，自动插入 ${coDrivingGateCount} 个半自动人机共驾人工确认门禁）`,
    category: "custom",
    icon: "🧭",
    tags: ["browser-recorded", "semi-auto", "co-driving"],
    sopName: "general-semantic-flow.sop",
    sopGoal: `按录制示范完成「${name}」，遇到登录/支付/提交节点自动交由人工确认`,
    nodes: laidOut,
    edges,
    coDrivingGateCount,
  };
}
