# UI-08 Themes and AI Progress Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Deliver all five approved themes with Celadon default, a top-right AI entry and truthful real-time retrieval filenames in a refined desktop workspace.
**Architecture:** Keep Vue/Pinia UI preferences in localStorage and map palette/mode through shared CSS tokens. Add typed injected retrieval callbacks and bounded request-scoped progress events, consumed by the existing useAsk/requestId guard. Reuse existing settings, navigation, confirmations and conversation storage.
**Tech Stack:** Vue3, Pinia, TypeScript, CSS variables, Electron, existing Playwright/Vitest. No dependencies.
**Spec:** docs/superpowers/specs/2026-11-18-ui08-themes-and-progress.md (approved direction from the user).

## Global Constraints

- Default celadon; five IDs celadon/vermilion/graphite/cobalt/lilac; graphite recommended dark, others light; old explicit mode preserved on load.
- No content logs, no new telemetry; library-relative filename event maximum32, per path4096; requestId and cancellation guards remain.
- TS/JS <=400 lines, Vue <=300; i18n module for new copy; no v-html, no new dependencies. Only apps/desktop, packages/shared, packages/retrieval and docs in scope.
- No push, PR or merge. ADR0075 reserved.

## Review Focus

1. Damaged persisted preferences: deterministic safe defaults and no CSS attributes from arbitrary values — Task1 storage tests.
2. Theme switch on another settings screen: semantic colors and readable controls, no old hardcoded blue — Task1/3 E2E snapshots.
3. Native window controls and 720px width: top-right AI remains clickable, editor nonzero — Task3 E2E.
4. Cancel/switch vault after candidate events: no stale filenames, no content exposure to another request — Task2/3 unit and E2E.
5. Candidate/chunk counts and final filtering differ: report distinct actual files, do not label every candidate as selected — Task2 retrieval tests and delayed judge E2E.

### Task 1: Theme preferences and canonical tokens

**Files:** new renderer/lib/color-themes.ts, styles/color-themes.css, components/SettingsAppearance.vue, i18n/zh-CN-workspace.ts; modify stores/ui.ts, main.ts, SettingsView.vue; tests/ui-themes.test.ts.
**Interfaces:** ColorTheme ID union and COLOR_THEMES configuration; store.colorTheme/setColorTheme(id) controls data-color-theme, existing theme/resolvedTheme controls data-theme. CSS declarations are the sole palette source for previews and runtime.
- [x] Write tests for default, malformed preference fallback, all five IDs, palette selection recommended mode, explicit mode override and persisted reload. Run RED.
- [x] Implement config/store/CSS/settings preview grid; apply before Vue mount to avoid theme flash, validate unknown values. Run tests GREEN.
- [x] Commit task with [UI-08].

### Task 2: Honest request-scoped retrieval events

**Files:** retrieval/deep/{types,deep}.ts, shared/ai-contracts.ts; main/ask-session.ts/ask-service.ts; renderer/lib/ask-progress.ts/composables/useAsk.ts; tests in retrieval and desktop.
**Interfaces:** DeepOptions.onProgress({phase:'candidate'|'selected',hop:number,paths:string[]}):void. AiAskEvent {type:'retrieval',requestId,phase,hop,paths}. Session.retrieval(progress). AskProgress.retrieval optional {candidates:string[],selected:string[],hop:number}; bounded32. Renderer useAsk exposes retrieval ref, reset clears; main filters cancellation.
- [x] Write RED callback tests for candidates before delayed judge, final selected, and abort; strict event schema and stale event filtering tests.
- [x] Implement callbacks for hop0/gather/final; sanitize/bound event; wire main pure search and deep search and existing streaming. Run GREEN.
- [x] Commit task with [UI-08].

### Task 3: Workspace surfaces and runtime verification

**Files:** AppTitleBar/AppShell/AppSidebar, new SidebarSearch/AskRetrieval components, AskSidebar/AskThread/AskComposer/AskReply, styles; new e2e/ui08.mjs and migrated existing E2E.
**Interfaces:** titlebar ask toggle uses ui.askVisible; search opens shared QuickSearch. AskThread gets current retrieval and renders trail; completed last message retains runtime trail, others use stored sources/trace. Sources remain same safe navigation.
- [x] Write failing UI/E2E coverage for five theme previews/default/reload, AI button, live filenames before delayed generation, cancellation, multiline IME and narrow layout.
- [x] Implement header safe area, refined shared surfaces and typography, palette grid, multi-line composer, compact sources and live reading trail. Migrate old SidebarAsk selectors to top-right entry and composer textarea.
- [x] Run pnpm check/test/build; real Electron ai08–ai15, ui04/05/07/08 and sibling settings. Inspect five theme screenshots and one narrow screen.
- [x] Run premium static audit/checklist, fix scoped issues; update DESIGN, ADR0075, handbook07, STATUS待审 and AGENTS ADR list. Fresh-context final review, fix important findings with regressions; commit.

## Ledger

- User approved all five directions and asked for implementation with Celadon default; proceed without another design approval round. Native implementation in this session, fresh review at end.

- Task1: 3 theme preference tests RED→GREEN; both type projects pass. CSS preview and runtime share palette declarations; retained existing explicit brightness preferences.

- Task2: callback/session/filter tests RED→GREEN, retrieval package and request/vault cancellation tests pass. Events include actual total distinct count separately from the maximum32 visible paths; selected replaces final collection. Both type projects pass.

## Independent review and fix pass

- Fresh-context review found no Critical and four Important items; all fixed with RED→GREEN regressions: blocked/quota localStorage mounting, QuickSearch unsaved bypass, opaque text-overlay selection, and later-hop files hidden behind cumulative-first display.
- Regraded six reported minors by user effect: candidate totals omitting final graph evidence (truthful progress), unassigned trail attached to old reply after read failure (evidence identity), drive/NUL paths (strict relative-path boundary), scope focus escape (keyboard workflow), text/syntax contrast (readability) and default-only reload test (persistence acceptance gap). These are required quality constraints for this work, all addressed in the same fix pass; no scoring or database changes.
- Candidate events carry a recent bounded batch plus actual cumulative total; finalization reports the entire pending pool before selected. Renderer keeps recent names first and final selection replaces selected paths. Unit graph-overflow fixture demonstrated the old missing file before the fix.
- RED evidence: /tmp/zznote-ui08-review-red.log (9 unit failures); /tmp/zznote-ui08-search-guard-red.log, scope-red.log and selection-red.log (3 actual Electron regressions). Corresponding unit group GREEN 7 files/42 tests. Final whole-suite evidence follows.
- Token audit: all 10 palette/mode combinations enforce 4.5:1 for UI primary/secondary/tertiary on canvas and surface and all syntax colors on reading surface. TextViewer's transparent overlay uses a separate translucent selection token.
- Existing UI04 expected zero titlebar controls; migrated its assertion to exactly the one approved AI toggle. New UI08 reload assertion uses lilac + dark rather than default Celadon, then restores Celadon for remaining screenshots.

- Runtime guard test now waits for the filtered result set (one exact target path), rather than merely text already present in the initial all-files list; this removes a test-only debounce race when verifying discard navigation.

- Runtime scope checks exposed a focus-out microtask race: native mouse transitions can temporarily place focus on body and remove the menu before radio/checkbox change. Close only on an explicit external relatedTarget (outside pointer already closes); AI12/AI15 and mouse choice/checkbox guard cover actual scope persistence. A UI04 page-load failure overlapped a rebuild; those runs are repeated only after build completion.

- Visual inspection of the 780px screenshot showed only180px reading width. Ruling: temporarily hide navigation when AI plus navigation would leave <360px for notes, preserve sidebarVisible and restore at wide width; reveal-navigation button may close AI on explicit click. UI08 E2E measured the old narrow failure before the change, then requires >=360px and preference restoration.

- Native resize verification waits for the actual navigation hidden state before measuring layout; innerWidth can update one frame before the Vue resize listener. This is a DOM-state wait, not a fixed delay.

## Final verification

- `pnpm check`: all six gates pass (552 source files, no dependency direction or size violations). Existing lint warnings remain. Local secrets check uses the built-in rules; CI provides gitleaks.
- `pnpm test`: 150 files / 2065 tests pass; statements92.15%, branches81.92%, functions94.02%, lines95.07%.
- `pnpm build`: pass, existing externalized-node-module and large chunk warnings remain.
- Final Electron set all pass: ui08, ui08-guards, ai07, ai08, ai09, ai10, ai11, ai12, ai13, ai14, ai15, ui04, ui05, ui07, ed07, ed07b (16 scripts). Final extra UI08 verifies narrow reveal/restore control and top AI navigation from settings after native layout settles.
- Premium static strict audit: zero findings; manifest and UX owners checked. Theme contrast test covers all ten modes. No private content or credentials were used in test screenshots.
- Actual screenshots: docs/design/evidence/UI-08-themes.png, UI-08-live-retrieval.png, UI-08-narrow.png. No generated mockup is used as runtime UI.
- Fresh independent review findings and runtime focus fixes are addressed; no deferred findings. Windows-native window and real model quality remain unmeasured, as documented in ADR0075.
- Local feature commits only; no push, PR or merge.
