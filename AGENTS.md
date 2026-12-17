# Project Operating Instructions (`AGENTS.md`)
> **Scope:** Repo-specific facts only (inherits universal workflow from global `AGENTS.md` — never duplicate it here).

## 1. Run & Recover (Quickstart for Humans & Low-Quota Models)
* **Start Local Loopback Service (`127.0.0.1:8787`):** `.\local-service\start.cmd` *(override port with `OMNI_PORT`)*
* **Run Full Local Gate:** `npm run test:all` *(syntax -> a11y -> unit -> service)*
* **Real-Browser PDF Check (Windows Edge/Chrome):** `npm run test:pdf`
* **If Broken:** Run `npm run test:all` and `python scripts/validate-repo.py`; check Section 5 traps and `docs/DECISIONS_AND_TRAPS.md` before changing code.

## 2. Repository Identity & Stack
* **Project Name:** Web Clipper Manager (`web-clipper-manager`)
* **Verification Mode:** `[GitHub-First (Remote Configured)]` — `https://github.com/Mostakim2005/web-clipper-manager`, authoritative runner `.github/workflows/ci.yml`
* **Runtime / Language:** Node.js 20+, plain JavaScript (ES modules inside `extension/`, CommonJS in `local-service/`, zero TypeScript/bundler)
* **Framework / Host:** Chromium Manifest V3 extension (`extension/`) + Node loopback HTTP service (`local-service/host.js`)
* **Target OS / Build Output:** Windows x64 unpacked `extension/` folder (or `msedge.exe --pack-extension`); `package.json` and `extension/manifest.json` versions (`1.0.1`) must match
* **Shared Libraries & Local Ports:** Local loopback service on `127.0.0.1:8787` (`OMNI_PORT` override; tests use `8797`/`8799`)
* **Integrates With:** Obsidian vault (`local-service/host.js`), local `yt-dlp.exe` (Tier 1 native captions), and `RAG Manager` (`127.0.0.1:27130` for `/v1/ingest/event` live indexing and last-resort Groq Whisper v3 transcription; multi-account YouTube watch queue is shelved)

## 3. Verification & Build Commands
* **Syntax & Manifest Check:** `npm run test:syntax`
* **Unit Tests (`jsdom`):** `npm test`
* **Integration Tests (Service):** `npm run test:service`
* **Accessibility / Markup Tests:** `npm run test:a11y`
* **Full Local Gate:** `npm run test:all`
* **Security & Secret Scan:** `npm audit --audit-level=high`
* **Structure & Hygiene:** `python scripts/validate-repo.py`

## 4. Repository Layout
* `extension/` — Loadable MV3 extension (`manifest.json`, `src/background.js`, `src/content/{lib,extract}.js`, `src/lib/{render,settings,rpc}.js`, `src/pages/`, `src/vendor/`)
* `local-service/` — Loopback HTTP service (`host.js`, `transcript.js`, `pentagram.js`, `start.cmd`)
* `test/` — `jsdom` fixtures plus service, PDF, accessibility, and syntax suites
* `tools/` — Icon and key generators, autostart installer (`tools/extension-key.json` is gitignored)
* `scripts/` — `validate-repo.py` and `report-ci-failure.py` (shared Agents Framework CI helpers)
* `docs/` — `PRODUCT.md` (Intent), `DECISIONS_AND_TRAPS.md` (Choices & Traps), `ARCHITECTURE.md` (Execution), `modules/`

## 5. Critical Trap Warnings (1-Line Pointers)
*(Full rationale and `file :: symbol` anchors live in `docs/DECISIONS_AND_TRAPS.md`.)*
* **Content Script Load Order:** Never reorder `CONTENT_FILES` or module-ize content scripts; `globalThis.OC` relies on execution order.
* **Never Leave Debugger Attached:** Never attach `chrome.debugger` outside `withDebugger`; leaked sessions leave a banner and block subsequent captures.
* **Path Traversal & Loopback Only:** Always use `assertInside`/`safeJoin`, bind `host.js` strictly to `127.0.0.1`, and never widen `FETCH_JSON_ALLOWED_HOSTS` casually.
* **Preserve `omni-` Prefix & Storage Keys:** Never rename `omni-` note/asset IDs or `DEFAULTS` keys without storage migration.
* **Adapters Must Not Emit Markdown & Rejected Sources Stay Out:** Adapters only return `Clip` (`renderNote` formats); never re-add removed sources/formats/callouts from `docs/PRODUCT.md`.
* **PowerShell Encoding, Facebook Heuristics & Windows Symlinks:** Never rewrite source with PowerShell defaults (mangles em-dashes), keep structural Facebook scoring, and pass `'junction'` for win32 test symlinks.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **web-clipper-manager** (690 symbols, 1773 relationships, 52 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact before editing.** Use `impact({target: "symbolName", direction: "upstream"})` or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .`; report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "main"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "main" --repo .`.
- MUST warn on HIGH/CRITICAL `risk` pre-edit; never use `riskSharedAxes` to waive a HIGH/CRITICAL `risk` warning. Compare File/symbol: MCP File omits axes; Graph-RAG expands File.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- **MUST use `query({search_query: "concept"})` for concepts/flows, `context({name: "symbolName"})` for a named symbol, or `impact` for blast radius, on read-only callers, dependencies, imports, or execution flow.** Graph first; text search only for empty/`UNKNOWN`/literals.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/web-clipper-manager/context` | Codebase overview, check index freshness |
| `gitnexus://repo/web-clipper-manager/clusters` | All functional areas |
| `gitnexus://repo/web-clipper-manager/processes` | All execution flows |
| `gitnexus://repo/web-clipper-manager/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
