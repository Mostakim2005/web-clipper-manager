# Project Operating Instructions (`AGENTS.md`)
> **Notice:** This project inherits the user profile, confirmation gates, OS-default vs. Shared Libraries/Ecosystem Registry rules, GitHub-First CI/CD defaults, Top-Secret Local-Only rules, closed-loop `AUDITS.md`/`UIUX.md` and `Downloads\` report routing, pre-commit doc sync, and visual/doc standards from the master `AGENTS.md`. Those rules are **not** repeated here.

## 1. Repository Classification & Tech Stack
* **Project Name:** Web Clipper Manager
* **Verification Mode:** `[GitHub-First (Remote Configured)]` — `origin` is `github.com/Mostakim2005/web-clipper-manager`
* **Runtime / Language:** Node.js 20+; JavaScript only. ES modules inside the extension, CommonJS in the local service. No TypeScript, no bundler.
* **Framework / Host:** Chromium Manifest V3 extension (vanilla DOM, classic content scripts injected on demand) plus a Node loopback HTTP service.
* **Target OS / Build Output:** Developed on Windows x64. Ships as an unpacked `extension/` folder, or a packed `.crx` (`msedge.exe --pack-extension`). There is no `.exe` build.
* **Shared Libraries & Local Ports:** No shared JS/WASM assets from `%LOCALAPPDATA%\SharedLibraries`. Local service listens on `127.0.0.1:8787` (`OMNI_PORT` overrides); tests use `8797`/`8799`.
* **Current Version:** `1.0.0` in both `package.json` and `extension/manifest.json` — these two must stay in lockstep.

## 2. Verification & Build Commands (Mirrored in CI)
* **Install:** `npm ci`
* **Format & Lint:** `npm run test:syntax` — no linter is configured; this parses every extension file and resolves every manifest reference instead.
* **Static Type Check:** None — plain JavaScript, no TypeScript.
* **Unit Tests:** `npm test` (jsdom: Readability + Turndown + all adapters + full note render)
* **Integration Tests:** `npm run test:service` (boot, save, traversal guard, backup, inlining)
* **Accessibility / Markup Tests:** `npm run test:a11y`
* **Full Local Gate:** `npm run test:all` (syntax → a11y → unit → service)
* **Real-Browser PDF:** `npm run test:pdf` — Windows only, needs installed Edge/Chrome
* **Security & Secret Scan:** `npm audit --audit-level=high`
* **Build & Smoke Test:** CI validates `manifest.json` parses, its version matches `package.json`, and every referenced file exists.
* **Structure & Doc Parity:** Built-in Stage 8/9 check in `.github/workflows/ci.yml` (UTF-8 no-BOM, doc headers, `[TYPE: Slug]` cross-links, live `path :: symbol` anchors, no HTML in `docs/`).

## 3. Repository Directory Structure & Conventions
* `.github/workflows/` — GitHub Actions CI (`ci.yml` on push/PR, patch-ready failure report artifact).
* `extension/` — the loadable MV3 extension. `manifest.json` pins the extension ID via `key`.
* `extension/src/background.js` — message router, service calls, CDP capture, PDF/PNG/HTML export.
* `extension/src/content/` — `lib.js` (shared `globalThis.OC` helpers) then `extract.js` (source adapters). Load order is fixed in `CONTENT_FILES`.
* `extension/src/lib/` — `render.js` (pure `Clip` → Markdown), `settings.js` (defaults + storage), `rpc.js` (page → worker helper).
* `extension/src/pages/` — popup and options (also the side-panel page).
* `extension/src/vendor/` — Readability, Turndown, Turndown GFM, marked. Vendored; no remote code.
* `local-service/` — loopback HTTP service (`host.js`) and `start.cmd`.
* `test/` — jsdom fixtures plus service, PDF, accessibility and syntax suites.
* `tools/` — icon and key generators, autostart installer. `tools/extension-key.json` is git-ignored.
* `docs/` — the interconnected suite (`PRODUCT.md`, `ARCHITECTURE.md`, `DECISIONS_AND_TRAPS.md`, `modules/`). Scan with `grep -n -A 1 "^### \[" docs/` and read only the matched slice.
* `preview/` — on-demand HTML visual dashboards. Never put HTML inside `docs/`.

## 4. Critical Trap Pointers (1-Line Warnings Only)
* **`[TRAP: Content-Script-Load-Order]`:** Never reorder `CONTENT_FILES` or module-ise the content scripts; `globalThis.OC` is built by execution order — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Never-Leave-The-Debugger-Attached]`:** Never attach `chrome.debugger` outside `withDebugger`; a leaked session leaves a banner and blocks the next capture — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Path-Traversal-Guards]`:** Never join a caller-supplied path without `assertInside`/`safeJoin` — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Service-Must-Bind-Loopback-Only]`:** Never bind the service to `0.0.0.0` or widen its accepted origins — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Metadata-Fetch-Host-Allowlist]`:** Never add hosts to `FETCH_JSON_ALLOWED_HOSTS` casually; the worker fetches with extension privileges — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Omni-Prefix-Is-Data-Not-Branding]`:** Never rename the `omni-` note-ID and asset prefix; it is already stored in the vault — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Editing-Source-Files-With-PowerShell-Defaults]`:** Never rewrite source with PowerShell `Set-Content` defaults; it mangles em dashes and arrows — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Adapters-Must-Not-Emit-Markdown]`:** Never format note text inside an adapter; only `renderNote` formats — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Renderer-Follows-Owner-Decisions]`:** Never re-add engagement callouts, per-source subfolder trees or YouTube — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Rejected-Features-Are-Not-Easy-Wins]`:** Never add a source, format, destination or browser that `docs/PRODUCT.md` lists as removed — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Facebook-Extraction-Is-Heuristic]`:** Never target generated Facebook class names; keep structural scoring — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Storage-Key-Rename-Breaks-Settings]`:** Never rename a `DEFAULTS` key without a storage migration — see `docs/DECISIONS_AND_TRAPS.md`.
* **`[TRAP: Windows-Symlink-Privilege-In-Tests]`:** Never create directory symlinks without `'junction'` on win32 — see `docs/DECISIONS_AND_TRAPS.md`.
