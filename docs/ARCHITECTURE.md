# System Architecture & Visual Flows (`ARCHITECTURE.md`)
> **1-Line Summary:** Single living map of how Web Clipper Manager works, why each tool was chosen, the canonical implementation code anchors, and safe recipes for extending it. *(Build and test commands live in root `AGENTS.md`; per-subsystem diagrams live in `docs/modules/subsystem-flows.md`.)*

## 1. High-Level Visual System Map
* **Plain-English Overview:** The content script reads the page the owner is looking at and turns it into one `Clip` object, with numbered image placeholders instead of real files. The background worker — the only privileged part — resolves those placeholders against the saved settings, renders the note, and either hands it to the popup for review or writes it straight to the vault through the small local service. Every export (PDF, PNG, HTML) leaves through the same worker, so nothing bypasses one shared path.

```mermaid
flowchart TB
    %% Color Definitions (Obsidian & GitHub compatible)
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    Page([Browser page]):::startNode -->|content script reads DOM| Clip[Clip object with @@IMG:n@@ tokens]:::processNode
    Clip -->|EXTRACT message| Worker[Background worker: buildNote]:::processNode
    Worker -->|resolves tokens via settings| Render[renderNote: one note format]:::processNode
    Render -->|preview| Popup([Popup / side panel]):::startNode
    Popup -->|SAVE| Service[Local service 127.0.0.1:8787]:::processNode
    Worker -->|quick clip, no preview| Service
    Service -->|writes note and images| Vault[(Obsidian vault on disk)]:::outputNode
    Worker -->|EXPORT_PDF / EXPORT_HTML| Service
    Service -->|inlined asset bytes| Export([PDF / portable HTML]):::outputNode
    Worker -->|CDP attach and detach| Capture([Full-page PNG / page PDF]):::outputNode
    Worker -.->|service down| Fallback[Download-only degradation]:::trapNode

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = User Entry / UI Layer]):::startNode
        L2[Teal = Core Logic / State Controller]:::processNode
        L3[(Green = Persistent Storage / Output)]:::outputNode
        L4[Red = Error Guard / Fallback]:::trapNode
    end
```

## 2. Tech Stack & Why We Chose It

| Layer | Tool / Library | Plain-English Reason Why |
| :--- | :--- | :--- |
| Host / UI | Chromium MV3 extension, vanilla DOM | It has to run where the page is, in the browser the owner already uses, with no installer. |
| Article extraction | Mozilla Readability 0.6.0 (vendored) | Proven main-content detector; vendoring keeps it offline and satisfies MV3's no-remote-code rule. |
| HTML → Markdown | Turndown + turndown-plugin-gfm (vendored) | Reliable DOM-to-Markdown with tables and strikethrough; pure, so it can be unit-tested. |
| Markdown → HTML | marked 18.1.2 (vendored) | Needed for the note PDF and the HTML archive; small and predictable. |
| Extension logic | Classic scripts on `globalThis.OC` | MV3 content scripts cannot be ES modules and there is no bundler, so a shared namespace in a fixed load order is the honest option. |
| Local file access | Node loopback HTTP service | Workers cannot open a folder dialog or write a file; a local HTTP service can, and it is `curl`-debuggable. |
| Note PDF | puppeteer-core driving installed Edge/Chrome | Uses the browser the user already has instead of shipping a renderer. |
| Test harness | jsdom + plain Node scripts | Runs the real vendored pipeline against HTML fixtures, so tests exercise shipping code. |
| Settings storage | `chrome.storage.sync` | Survives extension reloads and follows the browser profile without a config file. |

## 3. Core Subsystems & Visual Feature Flows
*(Diagrams for each entry below are in `docs/modules/subsystem-flows.md`; update them in place when a flow changes.)*

### [SUBSYSTEM: Clip-Model-And-Token-Pipeline] | Aliases: @@IMG tokens, one object, adapter, placeholder, image resolution
> **1-Line Summary:** Adapters fill one `Clip` object whose body holds `@@IMG:n@@` placeholders, and the privileged layer later decides what each placeholder becomes.
* **Links:** `[FEATURE: Single-Clip-Model-One-Renderer]`, `[DECISION: Image-Tokens-Resolved-Downstream]`, `[TRAP: Adapters-Must-Not-Emit-Markdown]`
* **Plain-English Walkthrough:** The content script can read the DOM but cannot reliably fetch cross-origin images and must never touch disk, so it records image URLs beside numbered tokens in the Markdown body. The worker replaces each token with a wikilink, a relative Markdown path or the original remote URL, depending on settings and whether the service is reachable. Filenames come from a hash of the image URL, so re-clipping reuses the same file.
* **Code Anchors:** `extension/src/content/lib.js :: OC.stashImages`, `extension/src/content/lib.js :: OC.bestImageUrl`, `extension/src/lib/render.js :: resolveBodyTokens`, `extension/src/lib/render.js :: assetName`, `extension/src/background.js :: buildNote`

### [SUBSYSTEM: Source-Adapters] | Aliases: extractor, article, facebook, twitter, reddit, selection, detector
> **1-Line Summary:** One self-contained function per source turns a page into a `Clip`, including a selection branch, and no adapter ever emits Markdown itself.
* **Links:** `[FEATURE: Web-Article-Clipping]`, `[FEATURE: Selection-Clipping]`, `[TRAP: Facebook-Extraction-Is-Heuristic]`
* **Plain-English Walkthrough:** `OC.detectSource` maps the hostname to a source id, and `OC.extract` runs the matching adapter — Readability for articles, structural scoring plus comment stripping for Facebook, allowlisted metadata with a DOM fallback for Twitter, the public JSON view plus a bounded comment walk for Reddit. When `mode` is `selection`, the same orchestrator clips only the highlighted range and marks `kind: selection` instead.
* **Code Anchors:** `extension/src/content/extract.js :: OC.detectSource`, `extension/src/content/extract.js :: OC.extract`, `extension/src/content/extract.js :: extractArticle`, `extension/src/content/extract.js :: extractFacebook`, `extension/src/content/extract.js :: extractTwitter`, `extension/src/content/extract.js :: extractReddit`

### [SUBSYSTEM: Note-Renderer] | Aliases: renderNote, frontmatter, yaml, filename, callouts
> **1-Line Summary:** One pure function turns a `Clip` plus settings into the finished note text, including frontmatter, filename and callouts.
* **Links:** `[FEATURE: Stable-Note-Identity]`, `[DECISION: Hand-Rolled-YAML-Serializer]`, `[TRAP: Renderer-Follows-Owner-Decisions]`
* **Plain-English Walkthrough:** This module has no DOM and no `chrome` API, which is why it is unit-tested directly in Node. It builds the filename from a template, strips Windows-illegal and reserved names, resolves the attachment location, rewrites image tokens, serialises frontmatter by hand, and appends the optional source and completeness callouts.
* **Code Anchors:** `extension/src/lib/render.js :: renderNote`, `extension/src/lib/render.js :: yamlScalar`, `extension/src/lib/render.js :: buildNoteFilename`, `extension/src/lib/render.js :: sanitizeFilename`, `extension/src/lib/render.js :: attachmentDir`, `extension/src/lib/render.js :: relativeDir`, `extension/src/lib/render.js :: normalizeImageLinks`, `extension/src/lib/render.js :: clipId`, `extension/src/lib/render.js :: formatDateTokens`

### [SUBSYSTEM: Loopback-Service-And-Vault-Writes] | Aliases: host.js, 8787, save op, traversal guard, backup, exists check
> **1-Line Summary:** A small local HTTP service writes notes and images into the vault, refusing any path that escapes it and backing up hand-edited notes.
* **Links:** `[FEATURE: Obsidian-Vault-Writing]`, `[FEATURE: Duplicate-Note-Detection]`, `[TRAP: Path-Traversal-Guards]`
* **Plain-English Walkthrough:** The extension cannot write files, so it posts JSON to this service. Every path is resolved to a real path and checked against the vault root, so `..` and symlinks cannot climb out. It downloads images into the chosen attachment folder, answers an `exists` probe before saving, and writes a timestamped backup when the target note already exists.
* **Code Anchors:** `local-service/host.js :: startHttp`, `local-service/host.js :: dispatch`, `local-service/host.js :: opSave`, `local-service/host.js :: opExists`, `local-service/host.js :: opPing`, `local-service/host.js :: writeAssets`, `local-service/host.js :: download`, `local-service/host.js :: assertInside`, `local-service/host.js :: safeJoin`, `local-service/host.js :: requireVault`, `local-service/host.js :: resolveRealWithMissingTail`

### [SUBSYSTEM: Asset-URI-Export-Contract] | Aliases: asset scheme, inlining, data uri, export bridge
> **1-Line Summary:** `asset://name` is the single reference format shared by the note PDF and the HTML archive, so both exporters resolve images the same way.
* **Links:** `[FEATURE: Note-PDF-Export]`, `[FEATURE: Self-Contained-HTML-Archive]`, `[DECISION: Asset-URI-As-Export-Contract]`
* **Plain-English Walkthrough:** Markdown cannot become a PDF or a portable HTML file until its images are real bytes. Rather than each exporter inventing a scheme, both emit `asset://omni-<hash>.jpg`; the service reduces the name with `path.basename`, looks it up in the attachment folder, and swaps in a data URI. With no service, the archive falls back to remote URLs and the popup says so.
* **Code Anchors:** `local-service/host.js :: inlineAssetRefs`, `local-service/host.js :: opPdf`, `local-service/host.js :: opSaveHtml`, `extension/src/background.js :: renderPdfHtml`, `extension/src/background.js :: renderArchiveHtml`

### [SUBSYSTEM: Privileged-Capture-Via-Debugger] | Aliases: captureBeyondViewport, printToPDF, debugger attach, full page, tile stitching
> **1-Line Summary:** Full-page screenshots and live-page PDFs go through a per-operation debugger session that is always detached, with tiled capture past the single-shot height cap.
* **Links:** `[FEATURE: Full-Page-Screenshot]`, `[FEATURE: Live-Page-PDF-Export]`, `[TRAP: Never-Leave-The-Debugger-Attached]`
* **Plain-English Walkthrough:** Background pages cannot screenshot past the viewport or print a page, so the extension borrows the DevTools protocol for exactly one operation: attach, act, detach in a `finally` block. That is why the browser shows a short debugging banner during those actions and nowhere else. Very tall pages are captured in tiles up to the stitched cap, and the popup reports when the page was cut.
* **Code Anchors:** `extension/src/background.js :: withDebugger`, `extension/src/background.js :: captureFullPage`, `extension/src/background.js :: printPagePdf`, `extension/src/background.js :: MAX_SINGLE_SHOT_HEIGHT`, `extension/src/background.js :: MAX_STITCHED_HEIGHT`

### [SUBSYSTEM: Message-Routing-And-Command-Surface] | Aliases: handle, PING, EXTRACT, message bridge, commands, context menu
> **1-Line Summary:** Every action the UI can take arrives at one dispatcher, which also rejects privileged operations coming from a content script.
* **Links:** `[FEATURE: Quick-Clip-Context-Menu-And-Shortcuts]`, `[FEATURE: Editable-Preview-Popup-And-Side-Panel]`, `[DECISION: On-Demand-Content-Script-Injection]`
* **Plain-English Walkthrough:** The popup, options page, context menu and content script all speak the same small message vocabulary. A single `handle` function routes each message to privileged code, and the listener refuses anything a content script is not allowed to ask for. New capabilities therefore become deliberate additions rather than side effects.
* **Code Anchors:** `extension/src/background.js :: handle`, `extension/src/background.js :: serviceCall`, `extension/src/background.js :: hostStatus`, `extension/src/background.js :: ensureContent`, `extension/src/background.js :: sendToTab`, `extension/src/background.js :: runSilentClip`, `extension/src/lib/rpc.js :: send`

### [SUBSYSTEM: Three-Tier-Degradation] | Aliases: extension only, offline fallback, partial, no service
> **1-Line Summary:** The tool works in three increasingly capable tiers, and nothing ever hard-fails into a blank note.
* **Links:** `[FEATURE: Graceful-Degradation]`, `[FEATURE: Markdown-Download-And-Clipboard]`
* **Plain-English Walkthrough:** The extension alone gives extraction, preview, editing, Markdown download, copy, page PDF and an HTML archive with remote images. Adding the local service gives vault writes, image downloads, the note PDF, inlined archives and native folder pickers. Anything missing is recorded in the completeness report and rendered as a warning callout rather than hidden.
* **Code Anchors:** `extension/src/background.js :: hostStatus`, `extension/src/background.js :: handle`, `extension/src/lib/settings.js :: getSettings`

### [FLOW: Article-To-Note] | Aliases: clip an article, Readability pipeline, end to end
> **1-Line Summary:** From clicking Clip on an article to a Markdown note in the vault, including image download and token resolution.
* **Links:** `[FEATURE: Web-Article-Clipping]`, `[SUBSYSTEM: Source-Adapters]`, `[SUBSYSTEM: Clip-Model-And-Token-Pipeline]`
* **Plain-English Walkthrough:** The worker ensures the content script is present, asks it to extract, and receives a `Clip` whose body holds image tokens. It computes the note and asset paths, resolves the tokens, renders the note, then posts the note and its assets to the service, which writes them into the vault.
* **Code Anchors:** `extension/src/content/extract.js :: extractArticle`, `extension/src/background.js :: buildNote`, `extension/src/background.js :: persist`, `local-service/host.js :: opSave`

### [FLOW: Social-Post-To-Note] | Aliases: facebook clip, tweet clip, reddit thread, social capture
> **1-Line Summary:** One shared path for Facebook, Twitter/X and Reddit, differing only in the adapter and its optional metadata fetch.
* **Links:** `[FEATURE: Facebook-Post-Clipping]`, `[FEATURE: Twitter-X-Post-Clipping]`, `[FEATURE: Reddit-Thread-Clipping]`, `[DECISION: One-Clip-Object-One-Renderer]`
* **Plain-English Walkthrough:** `OC.detectSource` picks the adapter from the hostname. Twitter and Reddit may ask the worker for allowlisted JSON metadata first and fall back to the DOM; Facebook scores candidate containers and strips nested comments. All three return the same `Clip` shape, so the rest of the pipeline is identical.
* **Code Anchors:** `extension/src/content/extract.js :: extractFacebook`, `extension/src/content/extract.js :: extractTwitter`, `extension/src/content/extract.js :: extractReddit`, `extension/src/background.js :: fetchJson`, `extension/src/background.js :: buildNote`

### [FLOW: Selection-Clip] | Aliases: clip selection, highlighted text, right-click selection
> **1-Line Summary:** A right-click on highlighted text produces a silent note containing only that selection.
* **Links:** `[FEATURE: Selection-Clipping]`, `[TRAP: Adapters-Must-Not-Emit-Markdown]`
* **Plain-English Walkthrough:** The context menu fires with `mode: 'selection'`. The worker passes that option through extraction, where the orchestrator clones the selected ranges into a detached holder, absolutises links, stashes images and converts to Markdown with `kind: selection`. The note then takes the normal render and save path.
* **Code Anchors:** `extension/src/background.js :: runSilentClip`, `extension/src/content/extract.js :: OC.extract`, `extension/src/lib/render.js :: renderNote`

### [FLOW: Export-To-PDF-And-HTML] | Aliases: note pdf, page pdf, html archive, export path
> **1-Line Summary:** Note PDF, live-page PDF and the portable HTML archive, each with its own capture route but one asset contract.
* **Links:** `[FEATURE: Note-PDF-Export]`, `[FEATURE: Live-Page-PDF-Export]`, `[FEATURE: Self-Contained-HTML-Archive]`, `[SUBSYSTEM: Asset-URI-Export-Contract]`
* **Plain-English Walkthrough:** The note PDF renders Markdown to styled HTML in the worker, then the service drives the installed browser through puppeteer-core to produce the PDF. The page PDF instead prints the live tab through the debugger protocol. The HTML archive is built in the worker and inlined by the service, or left with remote image URLs when the service is down.
* **Code Anchors:** `extension/src/background.js :: renderPdfHtml`, `extension/src/background.js :: renderArchiveHtml`, `local-service/host.js :: opPdf`, `local-service/host.js :: opSaveHtml`, `local-service/host.js :: inlineAssetRefs`, `local-service/host.js :: findChrome`

### [FLOW: Quick-Clip-And-Context-Menu] | Aliases: silent clip, right click, badge, keyboard shortcut
> **1-Line Summary:** The no-preview fast path: extract, render, write, and report the result on the toolbar badge.
* **Links:** `[FEATURE: Quick-Clip-Context-Menu-And-Shortcuts]`, `[DECISION: Backup-Instead-Of-Overwrite]`
* **Plain-English Walkthrough:** A context-menu click or `Alt+Shift+S` calls the silent clip routine, which builds the note with saved settings, persists it, then sets a green tick or a red bang on the badge for a few seconds. Failures are logged and shown on the badge instead of opening a dialog.
* **Code Anchors:** `extension/src/background.js :: runSilentClip`, `extension/src/background.js :: buildNote`, `extension/src/background.js :: persist`

## 4. Recipes: How to Add New Things Safely
* **To add a new source adapter:**
  1. Add `extract<Name>` next to the existing adapters in `extension/src/content/extract.js`.
  2. Register the hostname in `OC.detectSource`, and dispatch it in `OC.extract` (`extension/src/content/extract.js :: OC.extract`).
  3. Add a fixture under `test/fixtures/` and assertions in `test/run-tests.js :: check`.
  4. Confirm the source is listed as in-scope in `docs/PRODUCT.md` §2 before starting.
* **To add a new output format:** Do not. `docs/PRODUCT.md` §4 records why the four formats are fixed. If the owner approves one, follow the `renderArchiveHtml` pattern, add a `handle` case, and add a labelled button.
* **To add a new setting:**
  1. Add the key to `extension/src/lib/settings.js :: DEFAULTS` — never rename an existing key.
  2. Add the control to `extension/src/pages/options.html` and wire it in `extension/src/pages/options.js :: load`, `extension/src/pages/options.js :: save`.
  3. Extend `test/a11y-check.js :: check` so the control cannot lose its label.
* **To add a new vault-write operation:**
  1. Add `op<Name>` in `local-service/host.js` and register it in `local-service/host.js :: dispatch`.
  2. Route it from `extension/src/background.js :: handle`.
  3. Guard the path with `local-service/host.js :: assertInside` and add a traversal assertion in `test/service-test.js :: check`.

## 5. Security And MV3 Constraints
* Binds `127.0.0.1` only, never `0.0.0.0`; callers are limited to extension origins, with an optional shared token.
* Every path is resolved to a real path and checked against the vault root before any write; traversal is covered by a test.
* `asset://` names are reduced with `path.basename()` before joining, so an archive cannot reference outside the vault.
* Outbound metadata fetches go through an allowlist (`api.fxtwitter.com`, Reddit hosts) and are `https:` only.
* No credentials are stored and no remote code is loaded; every library is vendored.
* The debugger is attached for one operation and always detached in a `finally` block.

| Constraint | Consequence |
| :--- | :--- |
| Service worker has no DOM | Extraction lives in the content script |
| Service worker cannot open a file dialog | `opPickFolder` runs in the service through PowerShell `-STA` |
| `URL.createObjectURL` unavailable in the worker | Downloads happen in the popup, which has a real DOM |
| Background cannot screenshot past the viewport | `chrome.debugger` + `Page.captureScreenshot` with tiled stitching |
| Worker can be killed after ~30 s idle | Each clip is one short request; long PDF work is a single awaited call |
| No remote code | Readability, Turndown and marked are vendored under `extension/src/vendor/` |
| Content scripts are classic scripts | Helpers attach to `globalThis.OC`; load order is fixed in `CONTENT_FILES` |
