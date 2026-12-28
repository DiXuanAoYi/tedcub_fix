# Tedcub Agent Feature Map & Verification Contract

> Inspired by Dune / `control-glass` Feature Maps: a living map of user-facing surfaces, their Single Sources of Truth (SSOT), and deterministic verification preconditions so autonomous agents can execute, verify, and repair without human hand-holding.

## Baseline Preconditions

Before running live verification against a local server:
1. Run `npm run verify:gate` (static & architectural invariant checks).
2. Run `npm run typecheck` and `npm test` (0 errors, 0 failed tests).
3. Run `npm run build:web` and `npm run build:server`.
4. For live API smoke verification: `npm run test:smoke:spawn` (spawns isolated server, verifies health/API contracts, cleans up).

## Core Surfaces & SSOT Map

| Feature Area | Primary Files | Single Source of Truth (SSOT) | Key Invariants |
| :--- | :--- | :--- | :--- |
| **Built-in Browser Overlays & Native WebView2** | `packages/web-chat/src/components/BrowserPaneTab.tsx` | `packages/web-chat/src/utils/browser-overlay-state.ts` (`ALL_BROWSER_OVERLAY_IDS`) | Any open popover/modal MUST register in `BrowserOverlayId` so native WebView2 hides deterministically; hover-dismiss menus MUST use `useHoverIntentPopover`. |
| **Built-in Browser `...` More Menu** | `packages/web-chat/src/components/browser/BrowserMoreMenuPopover.tsx` | `BrowserPaneTab.tsx` callbacks + `POST /api/builtin-browser/open-external` | External open MUST pass `validateExternalBrowserUrl` (`http:`/`https:` only, no `shell: true`). Element picker injects `START_ELEMENT_PICKER_SCRIPT`, polls `POLL_ELEMENT_PICKER_SCRIPT`, opens `BrowserElementPickerModal`, and dispatches via `dispatchToPartnerOrToast`. |
| **Streaming Chat & Zero Root Re-render** | `packages/web-chat/src/components/ChatStage.tsx`, `App.tsx` | `packages/web-chat/src/stores/turnStreamStore.ts` (`useSyncExternalStore`) | High-frequency token streaming updates `turnStreamStore` directly; root `App.tsx` must stay at 0 re-renders per token. |
| **SQLite Room Storage & Zero-Copy Cache** | `packages/sop-kernel/src/storage.ts`, `kernel.ts` | `LocalSopStorage` (`deepFreeze` cache + `loadRoomMutable()`) | `listRooms()` / `loadRoom()` return deeply frozen immutable snapshots; any mutation path MUST call `loadRoomMutable()` or clone before `saveRoom()`. |
| **Multi-Account CLI & Anti-Ban Isolation** | `packages/harness-pi/src/cli-account-manager.ts`, `packages/server/src/routes/cli-accounts-routes.ts` | `tedcub-llm-config.json` (metadata only; credentials never written here) | Zero OAuth token extraction/replay; per-account isolated dirs (`0o700`) + per-account proxy relay; credentials never exposed in HTTP APIs or backup exports. |
| **Theme Contrast (Light & Dark)** | All `packages/web-chat/src/**/*.tsx` | Semantic CSS variables (`--bg-surface`, `--bg-elevated`, `--text-primary`, `--text-secondary`, `--border-subtle`) | Never pair hardcoded light-only/dark-only backgrounds and text colors without theme-aware classes or CSS variables. |
| **100x Expansion Suite (Hub / Trace / Eval / Gateway / E2EE Sync / Workflow Debugger)** | `packages/server/src/local-plugin-runtime.ts`, `workflow-debugger.ts`, `browser-sop-healer.ts`, `eval-workbench.ts`, `tedcub-bundle.ts`, `e2ee-sync.ts`, `packages/harness-pi/src/turn-trace.ts`, `packages/harness-auth/src/budget-policy.ts`, `packages/web-chat/src/components/ExpansionCenterModal.tsx` | `scripts/verify-agent-gates.mjs` (`monolith-ratchet`) + `scripts/verify-ui-e2e.mjs` (`npm run verify:ui`) | Local plugin hooks scrub secrets; `.tedcub` bundles require SHA-256 integrity; E2EE sync uses AES-256-GCM + scrypt with zero plaintext leakage; monolith line-count ceilings enforced. |
