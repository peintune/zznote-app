# 知周工作台交互契约

视觉规范见 docs/DESIGN.md，机器检查范围见 premium-ui.json。面向中文 macOS/Windows 本地笔记工作台；没有移动网页、共享 URL 或远程表格分页。

## Canonical UI Map

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
|---|---|---|---|---|
| Select/Listbox | SettingsAi native select; AskScopeBar authored disclosure + native radios; SettingsAppearance native buttons | shared provider contracts; docs/DESIGN.md | native OS popup for service selection; app-owned scoped menu; five palette previews | ai09/ai14/ui08 E2E |
| Form | component models + shared strict IPC schemas | packages/shared/src; renderer/lib/ipc.ts | novalidate; masked key fields; own validation; no browser alerts | ai09/ai15/ui08 E2E |
| Scrollbar | renderer/styles/tokens.css | docs/DESIGN.md | shared standards + WebKit baseline; explicit viewport scrollers | ui08 screenshots and code review |
| CRUD | useConversation + useAsk, main ConversationAsks and ConversationStore | docs/decisions/0074-ai-15-ask-sidebar.md | vault-scoped; app-owned rename/delete/clear confirmation; busy guards | conversation-store/conversation-ui tests; ai15 E2E |

## Shared behaviors

- Palette selection applies immediately, stores only UI preference locally, uses its recommended brightness. User can subsequently choose light/dark/system; reload preserves both. Invalid values fall back to Celadon/light. No network assets or fonts.
- Top-right AI button and Cmd/Ctrl+J open/close the same persistent aside. Settings may return to workspace through that button. Sidebar search opens existing QuickSearch; Escape restores prior view. Note navigation keeps AI aside open and uses the existing unsaved guard.
- Textareas preserve multiline content, disable manual resizing inside bounded editor/composer surfaces, and scroll when content exceeds available height. Ask Enter sends, Shift+Enter adds a line; IME composition cannot submit.
- Scope disclosure is non-modal and uses native radio/checkbox keyboard semantics; Escape closes it before closing the aside, outside click closes it, and disabled/busy state prevents changes. Native service selects intentionally retain OS popup geometry.
- Retrieval filenames come only from actual index candidates/current final sources, bounded and deduplicated. Request IDs and vault transitions invalidate stale display. Cancellation preserves partial answer under AI-15; it never becomes completed context. No file/prompt/progress logging or telemetry.
- When complete, live file trail collapses; historic replies retain stored sources and trace. Streaming text stays plain until final safe citation rendering. No v-html or fabricated progress percentage.
- Failures retain a readable error and saved failed question; users can resend in the same thread. Destructive history actions name the target and require a modal confirmation. Escape/cancel never deletes records. Sidebar hides only visually when closed; current generation can continue.
- UI preferences and themes affect all shared surfaces; semantic error/warning/success remain distinct. Native dark/light choices, reduced motion and focus outlines are maintained. Window title actions reserve platform control space; narrow width preserves >=180px main editor before reducing navigation.
