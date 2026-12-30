import assert from "node:assert/strict";
import test from "node:test";
import { buildClearEnhancedFindScript, buildEnhancedFindScript } from "./browser-find";
import {
  AGENT_WORKSPACE_GROUP_ID,
  closeAgentWorkspaceTabs,
  countAgentWorkspaceTabs,
  createInitialBrowserTabsState,
  ensureAgentWorkspaceTab,
  openOrFocusBrowserTab,
} from "./browser-tabs";

test("QW-2: buildEnhancedFindScript encodes query, flags and clear mode safely", () => {
  const s1 = buildEnhancedFindScript({ query: "foo.*bar", caseSensitive: true, regex: true, direction: "next" });
  assert.ok(s1.includes('"caseSensitive":true'));
  assert.ok(s1.includes('"regex":true'));
  assert.ok(s1.includes("data-tedcub-find"));

  const clear = buildClearEnhancedFindScript();
  assert.ok(clear.includes('"query":""'));
});

test("SE-3: Agent Workspace amber group isolates AI tabs and cleans them without closing user tabs", () => {
  let state = createInitialBrowserTabsState("https://example.com", false);
  const userTabId = state.tabs[0].id;

  const ai1 = openOrFocusBrowserTab(state, "https://docs.github.com", { forceNew: true }, false);
  state = ensureAgentWorkspaceTab(ai1.state, ai1.tabId, false);

  const ai2 = openOrFocusBrowserTab(state, "https://news.ycombinator.com", { forceNew: true }, false);
  state = ensureAgentWorkspaceTab(ai2.state, ai2.tabId, false);

  assert.equal(countAgentWorkspaceTabs(state), 2);
  const agentGroup = (state.groups ?? []).find((g) => g.id === AGENT_WORKSPACE_GROUP_ID);
  assert.ok(agentGroup, "Agent Workspace group should exist");
  assert.equal(agentGroup.color, "amber");

  const { state: afterClean, closedTabIds } = closeAgentWorkspaceTabs(state, false);
  assert.equal(closedTabIds.length, 2);
  assert.equal(countAgentWorkspaceTabs(afterClean), 0);
  assert.ok(
    afterClean.tabs.some((t) => t.id === userTabId),
    "User tab must remain intact after clearing Agent Workspace",
  );
});
