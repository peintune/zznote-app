# AI-15 Ask Sidebar Implementation Plan

**Spec:** `docs/design/AI-15-ask-sidebar.md` (user-approved implementation request).

**Goal:** Replace AskPanel with a persistent, resizable right sidebar, saved vault-scoped conversations and grounded follow-up questions.

**Base:** `feat/AI-14-judge-provider` at ca72e72; implement on `feat/AI-15-ask-sidebar`. ADR 0074 reserved.

## Constraints and decisions

- No new dependencies; Node SQLite only in main, histories only from main storage, all IPC schemas strict.
- Preserve streaming/requestId filtering, no HTML rendering, no logging prompts/titles/answers, no new telemetry.
- Recent history: 6 completed pairs, 800 assistant characters, 8000 total characters; remove old numeric citations.
- Rewrite uses chat, at most 2 pairs, 8s timeout and deterministic previous-question + current-question fallback. Original question remains final user message.
- Narrow layout temporarily hides existing AppPanel without changing its persisted preference; the Ask sidebar remains independent.
- Clear/delete require app-owned confirmation; busy conversations cannot be mutated. Vault switch clears renderer state/cancels pending display and cannot leak sources across vaults.
- All source files <=400 lines, Vue <=300; new copy in zh-CN-conv.ts.

## Task 1: Conversation storage and shared schemas

Owner: storage worker. Files: new `apps/desktop/src/main/conversations/**`, new `packages/shared/src/conversation-contracts.ts`, corresponding tests. Do not edit existing shared files; root wires exports/merges.

Export `openConversationStore(filename): ConversationStore` with `recovered:boolean`, `close()`, `create(vaultId):string`, `list(vaultId)`, `get(vaultId,id)`, `rename(vaultId,id,title)`, `delete(vaultId,id)`, `clear(vaultId):number`, `history(vaultId,id):{question:string,answer:string}[]`, `appendTurn(vaultId,id,turn):number` (assistant id).

`turn` has question, answer, status (done/cancelled/failed), scope (nullable), sources (nullable), meta (nullable). Shared exports `ConversationSummary`, `ConversationDetail`, `ConversationMessage`, `ConversationMeta` via inferred schemas. Message output fields: id,role,status,content,scope,sources,meta,createdAt. Meta: mode, degraded, rewritten, timings (nullable); trace optional. All six channels from the design, list output is an array, not a wrapper. `AskScopeSchema`/`AskTimingsSchema` will be exported from ai-contracts by root. No global Electron imports in store.

- [x] Write/run failing storage tests for CRUD, isolation, transactions, done-only history, secure deletion and corruption preservation.
- [x] Implement and run targeted tests; report chosen SQLite recovery/journal behavior.

## Task 2: AI history and rewrite

Owner: AI worker. Files: `packages/ai/**` only.

Export `AskHistoryTurn {question,answer}`, constants and `prepareAskHistory(history)`, `shouldRewriteQuestion(question,history)`, `rewriteAskQuestion(question,{history,generate,signal?}):Promise<string|null>`. `generate(messages,signal)` is injected by main and must be routed to chat there. Return null for no rewrite; fallback contains previous question plus current question; cancellation propagates, not fallback. Timeout must work even if generate ignores its signal.

Extend AskDeps with optional history and retrievalQuestion; keep askNotes signature. Retrieve with retrievalQuestion when provided but final prompt uses original question. qa_answer v2 and ask_rewrite preset, audits/goldens updated.

- [x] RED/GREEN tests for bounded, citation-free paired history, no old evidence, no-evidence guard, rewrite triggers/timeout/fallback/cancel and original final question.
- [x] Export public helpers/types and run package tests.

## Task 3: Sidebar UI

Owner: UI worker. Files: renderer components/composables/stores/styles/i18n, UI unit tests, new ai15 E2E only. Root owns preload/shared wiring and migration of existing E2E.

Use six conversation methods as `window.zz.ai.conversation.{list,get,create,rename,delete,clear}`; list `.data` is an array. ai.ask takes optional conversationId, output adds conversationId/messageId/rewritten nullable. Existing schema/types will be extended by root.

- [x] Replace AskPanel, build Sidebar/Thread/Composer/History components, reuse useAsk request filtering through useConversation, preserve source navigation without closing.
- [x] Persist askVisible/askWidth and generalize useSidebarResize via get/set/direction while preserving left sidebar behavior.
- [x] Entry new conversation semantics, text-only rendering, safe menu confirmations, streaming/cancel/error/empty states, scope restore, vault switches.
- [x] New ai15 E2E for saved conversations, follow-up, source click, cancellation, restart, narrow layout; report screenshots/verification.

## Task 4: Main integration, migration and verification

Owner: root. Existing shared schemas/index/ipc/preload-api, main lifecycle/ai-ipc/vault accessor, ask-service integration and new conversation IPC/service, existing E2E migration, docs.

- [x] Export reusable schemas, merge six channels and expose typed preload API.
- [x] Initialize userData store, use stable vault id, enforce per-conversation busy state, wrap ask with transactional success/cancel/failure persistence and bounded main-owned history. Strict outputs updated atomically.
- [x] Rewrite only answer mode with chat; keep original question for generation. Corruption recovery notice via ai.status optional field, shown once by UI.
- [x] Migrate all relevant dialog selectors and source-click expectations; run ai07-ai15 and ui04/ui05/ui07 regressions.
- [x] Run pnpm check/test for each integration milestone; final build/E2E and mutation checks for citations, done-only/isolation, and chat routing.
- [x] Update ADR 0074, handbook 07, STATUS待审 and AGENTS ADR list. Do not push/merge without a new request.

## Progress ledger

- 2026-11-18: Read design and repository rules; created branch and separate claim commit 937d9b4. AI-14 code is present on base branch. Storage/AI/UI implementation is separated by file ownership; root integrates main and contracts.

- Integration: added success-after-cancel guards, live requestId rejection, bounded SQL history, resolved scope persistence, and staged/serialized vault registry commits so failed persistence cannot desynchronize vault identity. Full final verification is recorded below after the run.

## Final verification

- `pnpm check`: six steps pass, including both type projects, dependency direction and file sizes. Existing lint warnings remain; local secret scan used built-in fallback because gitleaks is not installed.
- `pnpm test`: 146 files / 2049 tests pass. Coverage statements 92.15%, branches 81.92%, functions 94.02%, lines 95.07%.
- `pnpm build`: pass. Existing bundler externalization/chunk-size warnings remain.
- Electron regression set: vault, ai07–ai15, ui04, ui05, ui07. AI-15 also verified actual text rendering, partial cancellation, restart persistence, 420px drag result and 780px narrow window with 180px editor. Native window resize test waits for exact size plus layout frames before dragging.
- Mutation checks caught old citations retained, non-done turns admitted, cancelled history admitted, vault filtering removed, and rewrite routed to judge; original source restored byte-for-byte afterward.
- Review added two correctness fixes: cancellation checked on normal-success paths, and staged registry commits using an in-memory fork (not startup restore) so temporary offline vaults retain their identity. Tests include async mutation barrier and failed persistence.
- Documentation updated: ADR 0074, handbook 07, DESIGN, STATUS, AGENTS and the original design status. Real-model quality remains unmeasured; no push/PR/merge performed.
