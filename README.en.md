<div align="center">
  <img src="apps/desktop/resources/icon.png" alt="ZzNote application icon" width="124" height="124">
  <h1>ZzNote</h1>
  <p><strong>Keep your notes. Follow the evidence.</strong></p>
  <p>A local-first Markdown workspace with SAG2 embedding-free multi-hop retrieval and AI answers that cite your notes.</p>
  <p>
    <a href="https://github.com/peintune/zznote-app/releases"><img src="https://img.shields.io/badge/GitHub-Releases-181717?style=for-the-badge&amp;logo=github" alt="GitHub Releases"></a>
    <a href="https://github.com/peintune/zznote-app/actions/workflows/build.yml"><img src="https://img.shields.io/github/actions/workflow/status/peintune/zznote-app/build.yml?branch=main&amp;style=for-the-badge&amp;label=Build&amp;logo=githubactions" alt="Build status"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-19796C?style=for-the-badge" alt="MIT License"></a>
    <a href="https://arxiv.org/abs/2610.22588"><img src="https://img.shields.io/badge/Retrieval-SAG2-B58945?style=for-the-badge&amp;logo=sqlite" alt="SAG2 retrieval"></a>
  </p>
  <p><a href="README.md">简体中文</a> · <a href="#quick-start">Quick start</a> · <a href="#how-sag2-finds-evidence">SAG2</a> · <a href="#architecture">Architecture</a> · <a href="#develop-from-source">Development</a></p>
</div>

![ZzNote showing a local vault and a Markdown note with a table and a checklist](docs/images/workspace.png)

The screenshots show the current Chinese desktop interface. They use a sample vault and a mock model for the AI answer.

## What you can do

- **Write in your own folder.** Open any local folder as a vault. Notes are ordinary Markdown files. Switch between visual, source and split editing, and use backlinks, tags, templates and note history. You can open an existing Obsidian Markdown vault. Compatibility with plugins and proprietary syntax varies.
- **Ask questions across notes.** Start with offline keyword search or let the assistant gather evidence across several files. Answers can cite their sources, which you can open from the conversation. Limit a question to the entire vault, the current folder or the current note.
- **Capture and ask from anywhere on the desktop.** Global shortcuts open the capture inbox or a standalone assistant window. Both are also available from the workbench toolbar.
- **Connect external agents.** A local MCP server exposes tools for search, note reads, links and term expansion. It starts in read-only mode. Exclude folders in settings or hide a note with `mcp: false` in its frontmatter. See the [MCP guide](docs/handbook/09-mcp.md).
- **Bring in documents and take your work with you.** Import from supported sources, preview PDF and Office files, and export Markdown, HTML, PDF and Word. The assistant can also prepare downloadable reports and presentations.

## Quick start

1. Check [GitHub Releases](https://github.com/peintune/zznote-app/releases) for macOS Apple Silicon, macOS Intel and Windows x64 builds. You can also [run from source](#develop-from-source).
2. Open ZzNote and choose a folder with Markdown notes or start with an empty folder. Editing and keyword search work offline without an account.
3. For AI answers, open **Settings → AI services** and choose the hosted service or configure a compatible model. Hosted AI requires an account and uses the server-side credit wallet. A custom model uses your configured endpoint and credentials.

| Action | macOS | Windows |
| --- | --- | --- |
| Find a note | `⌘+P` | `Ctrl+P` |
| Open the in-app assistant sidebar | `⌘+J` | `Ctrl+J` |
| Toggle the standalone assistant globally | `⌘+Shift+J` | `Ctrl+Shift+J` |
| Capture from another app | `⌘+Shift+Space` | `Ctrl+Shift+Space` |

Global shortcuts work while ZzNote is running if the operating system can register them. Change the assistant shortcut under **AI services** and the capture shortcut under **Appearance**.

## How SAG2 finds evidence

ZzNote's deep retrieval is inspired by the [SAG2 paper](https://arxiv.org/abs/2610.22588). Indexing splits notes into passages with headings and source positions, then indexes their text in SQLite FTS5. Index construction uses no embeddings or model requests. A decision model evaluates evidence **when you ask a question**.

```mermaid
flowchart LR
    Files[Local Markdown and supported documents] --> Chunks[Chunk and tokenize]
    Chunks --> FTS[(Local SQLite FTS5)]
    Q[Question and vault scope] --> BM25[BM25 seed retrieval]
    FTS --> BM25
    BM25 --> Judge[Batch evidence judgment]
    Judge -->|More evidence needed| Hop[Activate passage terms<br/>and follow relevant note links]
    Hop -->|Retrieve unseen passages| FTS
    Judge -->|Enough evidence or budget reached| Rank[Rank evidence and assign citations]
    Rank --> Answer[Generate a cited answer]
```

1. **Retrieve initial candidates.** The query goes through the same tokenizer as the index, and BM25 retrieves matching passages. Quick search can return these local results directly.
2. **Evaluate passages together.** Deep retrieval sends the question, selected evidence and a batch of candidate passages to a configured JEV service or a chat model that returns structured judgments. It identifies direct evidence, bridge passages that can lead to other notes, and irrelevant passages.
3. **Follow the next clue.** Terms from high-scoring passages and note relationships such as backlinks and shared tags lead to new candidates. When retrieval stops, evidence is ranked and linked to its sources. If the judge is unavailable, retrieval can fall back to lexical evidence.

The application adds note-link expansion and batch judging to suit a personal vault. See the [retrieval guide](docs/handbook/08-retrieval-sag2.md) and [evaluation notes](eval/retrieval/README.md) for implementation details and reproducible experiments.

![The ZzNote assistant summarizes sample notes and links its claims to their source notes](docs/images/assistant.png)

## Architecture

```mermaid
flowchart LR
    UI[Vue workbench<br/>Tiptap and CodeMirror] <-->|Validated IPC| Main[Electron main process<br/>Files, AI and settings]
    Main <-->|Read and write| Vault[(Local Markdown vault)]
    Main <-->|Build and query| Index[Index worker]
    Index <-->|Incremental indexing| Vault
    Index -->|Update the index| FTS[(SQLite FTS5)]
    Main -->|Question and relevant material| Model[Hosted or custom model]
    Agent[External agent] <-->|Local stdio| MCP[MCP server]
    MCP -->|Scoped reads| Vault
    MCP -->|Search| FTS
```

| Layer | Implementation |
| --- | --- |
| Desktop and editor | Electron, Vue 3, TypeScript, Pinia, Tiptap 3 and CodeMirror 6 |
| File model | Markdown is the source of truth. The vault's `.zznote/` directory holds a rebuildable index |
| Retrieval and AI | SQLite FTS5, BM25 and SAG2-style multi-hop retrieval. The assistant supports tools, citations and local task recovery |
| External agents | Local stdio MCP, with tools to search first and read relevant notes as needed |

Editing and indexing happen locally. An AI request sends your question and relevant evidence or material you give the assistant to the selected model provider. Usage telemetry is opt-in and can be changed in settings. See the [architecture guide](docs/handbook/01-architecture.md) for data flows.

## Develop from source

Use Node.js **22.22 or later** (Node.js 24 LTS recommended) and **pnpm 12.18.0**. Install pnpm with `npm install -g pnpm@12.18.0` if needed.

```sh
git clone https://github.com/peintune/zznote-app.git
cd zznote-app
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` builds and launches Electron. To isolate development data from an installed copy, quit the running app and set `ZZNOTE_USER_DATA` before starting the development build.

```sh
# macOS
ZZNOTE_USER_DATA=/tmp/zznote-dev pnpm dev
```

```powershell
# Windows PowerShell
$env:ZZNOTE_USER_DATA = Join-Path $env:TEMP 'zznote-dev'
pnpm dev
```

| Command | Purpose |
| --- | --- |
| `pnpm check` | Types, lint, formatting, dependency rules, source size and secret scanning |
| `pnpm test` / `pnpm test:e2e` | Unit and Electron end-to-end tests |
| `pnpm build` | Build the main process, preload, workers and renderer |
| `pnpm dist:mac` / `pnpm dist:win` | Build installers for the current platform in `apps/desktop/release/` |

The app is in [`apps/desktop`](apps/desktop). The Markdown, index, retrieval, AI and MCP modules are in [`packages`](packages). See the [contribution rules](AGENTS.md) and [developer handbook](docs/handbook/README.md).

## License and security

The client source code is available under the [MIT License](LICENSE). Third-party code retains its own terms, as described in the [third-party notices](THIRD_PARTY_NOTICES.md). The official hosted service has separate account, quota and service terms.

Please use the [private reporting instructions](SECURITY.md) for security issues. For general feedback or feature requests, open a [GitHub issue](https://github.com/peintune/zznote-app/issues).
