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
* **Target OS / Build Output:** Windows x64 unpacked `extension/` folder (or `msedge.exe --pack-extension`); `package.json` and `extension/manifest.json` versions (`1.0.0`) must match
* **Shared Libraries & Local Ports:** Local loopback service on `127.0.0.1:8787` (`OMNI_PORT` override; tests use `8797`/`8799`)
* **Integrates With:** Obsidian vault (`local-service/host.js`) and planned YouTube URL/watch-queue handoff to `DeepTutor` / `RAG Manager`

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
* `local-service/` — Loopback HTTP service (`host.js`, `start.cmd`)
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
