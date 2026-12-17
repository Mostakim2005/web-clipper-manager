# Architectural Decisions, Waivers & Landmines (`DECISIONS_AND_TRAPS.md`)
Records the architectural pivots, the owner's settled format decisions, who made each choice, and the code areas that must never be "cleaned up". *(Full option tables and pivot diagrams live in `docs/modules/decision-rationale.md`; implementation anchors live in `docs/ARCHITECTURE.md`.)*

## 1. Architectural Decisions & Settled Choices

### Loopback HTTP Instead Of Native Messaging
Vault writes go through a tiny local HTTP service rather than Chrome native messaging, because the native-host path could not be made reliable on Windows.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** HTTP is reliable, `curl`-debuggable and has no 1 MB message cap; the native `.cmd` host did not launch dependably and a real `.exe` needed a toolchain. The `--stdio` escape hatch has since been removed.
* **Code Anchors:** `local-service/host.js :: startHttp`, `local-service/host.js :: dispatch`

### One Clip Object One Renderer
Adapters produce data, never Markdown; exactly one renderer turns that data into a note.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** One `Clip` shape plus one `renderNote`, instead of six adapters each formatting their own notes. A format change then happens in one file, not six.
* **Code Anchors:** `extension/src/lib/render.js :: renderNote`, `extension/src/content/extract.js :: OC.extract`

### Image Tokens Resolved Downstream
The page-side extractor emits `@@IMG:n@@` placeholders and the privileged layer decides whether each becomes a wikilink, a relative path or a remote URL.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Deferred resolution instead of page-side fetching, which cross-origin rules block and which would embed signing URLs that expire between capture and write.
* **Code Anchors:** `extension/src/content/lib.js :: OC.stashImages`, `extension/src/lib/render.js :: resolveBodyTokens`

### Hand Rolled YAML Serializer
Frontmatter is serialised by a small hand-written function instead of a generic YAML library.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** A tiny `yamlScalar` that quotes reserved words and escapes embedded quotes, because a generic stringifier produced broken frontmatter on titles containing `:` and quote marks.
* **Code Anchors:** `extension/src/lib/render.js :: yamlScalar`

### Backup Instead Of Overwrite
If a note already exists, the service writes a timestamped backup before replacing it rather than merging or silently overwriting.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Silent overwrite destroys hand annotations; merging needs a diff policy that does not exist. A backup preserves both facts and still finishes the capture.
* **Code Anchors:** `local-service/host.js :: opSave`

### Asset URI As Export Contract
Exports reference images as `asset://name`, which the service resolves to real bytes for a PDF or a self-contained HTML file.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** One shared scheme instead of per-exporter image logic. Two paths would mean two sets of edge cases; one scheme is resolved and tested once.
* **Code Anchors:** `local-service/host.js :: inlineAssetRefs`, `extension/src/background.js :: renderArchiveHtml`

### Pinned Extension Identity
The manifest carries a public key so the unpacked extension always receives the same ID, independent of its folder path.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** A path-derived ID changes whenever the folder moves, silently wiping settings and re-prompting for permissions.
* **Code Anchors:** `extension/manifest.json :: key`

### Accessibility Asserted In Markup
Accessibility is enforced by a test that parses the markup, not by visual inspection.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Eyeballing caught nothing and missed async status text with no live region. The test asserts names, labels, live regions, unique ids and script-to-markup wiring, and it has already caught a lost `aria-label`.
* **Code Anchors:** `test/a11y-check.js :: check`

### Obsidian Note Format Settled By Owner
On 2026-11-07 the owner settled the destination and note shape: one configured vault folder with Quick Save or manual selection, no engagement callouts, and one note per Telegram message.
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** A single configurable folder with a toggle, instead of per-source subfolder trees plus append/merge pipelines and metric callouts.
* **Code Anchors:** `extension/src/lib/render.js :: renderNote`, `extension/src/lib/render.js :: buildNoteFilename`

### Scope Override YouTube Direct Clip And 2 Tier Transcripts
On 2026-12-17 the owner overrode the prior YouTube exclusion: direct YouTube clipping (title, thumbnail, canonical link, and transcript) is now in scope via the single `Clip` -> `renderNote` pipeline, while the multi-account YouTube watch queue in `docs/PRODUCT.md` is `[SHELVED]` indefinitely.
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** Direct single-video `Clip` notes + 2-tier subtitle-first transcript extraction (native captions via `yt-dlp` first; Groq Whisper v3 via `RAG Manager` `:27130` strictly as a quota-preserving last resort across video/audio sites), instead of building a persistent multi-account watch-queue database or burning Groq Whisper quota on videos that already have captions.
* **Code Anchors:** `extension/src/content/extract.js :: OC.detectSource`, `local-service/host.js :: dispatch`

### Telegram One Note Per Message
Telegram clips from public channel pages (`t.me/s/<channel>`) produce one note per message, preserving the one-capture-one-note pipeline.
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** A stateful channel-merge engine would need note mutation and concurrency guards. Per-message notes reuse the existing `Clip` and renderer unchanged.
* **Code Anchors:** `extension/src/content/extract.js :: OC.extract`

### Drop Engagement Counts
Upvotes, likes, reposts and the old engagement callout are dropped, and the renderer no longer has an engagement path at all.
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** Metrics age immediately and clutter a personal knowledge base; scraping them also added a fragile, constantly changing parse per source.
* **Code Anchors:** `extension/src/lib/render.js :: renderNote`

### Social Posts No Bulk Comments Policy
Facebook, Twitter, Reddit, and YouTube never dump unfiltered comment threads; Reddit stays capped/optional, and planned comment support focuses on user-selected comments/branches.
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** Deep comment scraping breaks whenever the site changes and clutters notes. Allowing selective picking of specific comments/branches gives high signal without turning the vault into a noisy thread mirror.
* **Code Anchors:** `extension/src/content/extract.js :: extractFacebook`, `extension/src/content/extract.js :: extractTwitter`, `extension/src/content/extract.js :: collectRedditComments`

### Deliberately Narrow Scope
Scope is focused on Facebook, Twitter/X, Reddit, YouTube, Telegram (`t.me/s/`), and general web/Wikipedia articles, four formats, and two browsers (`docs/PRODUCT.md` §4 records permanently excluded sources such as Instagram).
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** Adding whatever is easy turns five failure modes into twenty. The written removal table in `docs/PRODUCT.md` §4 is read before anything new is proposed.
* **Code Anchors:** `extension/src/content/extract.js :: OC.detectSource`

### On Demand Content Script Injection
Extraction scripts are injected with `chrome.scripting.executeScript` when a clip is requested, not declared to run on every tab at browser start.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Passive `<all_urls>` content scripts run in every tab and frame for pages that may never be clipped, wasting memory and CPU. The manifest now declares no content scripts at all.
* **Code Anchors:** `extension/src/background.js :: ensureContent`, `extension/src/background.js :: CONTENT_FILES`

### Local Service Origin Pinning And Symlink Guards
The local service accepts only extension origins (with an optional shared token) and resolves real paths, so symlink escapes and cross-origin hijacking are refused.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Permissive CORS plus purely lexical `..` checks lets any web page call the service and a symlink walk past the vault boundary. Origins are pinned and `fs.realpathSync` validates the real target.
* **Code Anchors:** `local-service/host.js :: ALLOWED_ORIGINS`, `local-service/host.js :: resolveRealWithMissingTail`, `local-service/host.js :: assertInside`

### QoL Surface Shortcuts Side Panel Duplicate Check
Keyboard commands, the side panel and a pre-save existence check were adopted as small quality-of-life additions that fit the existing pipeline.
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Each addition reuses an existing message or service operation; none introduced a new note format, destination or stateful merge engine.
* **Code Anchors:** `extension/manifest.json :: commands`, `extension/src/pages/popup.js :: sidePanelBtn`, `local-service/host.js :: opExists`

### Node Host Orchestration And RAG Transcribe Boundary
Local transcript extraction (`yt-dlp.exe`) and `RAG Manager` (`:27130`) communication live 100% in Node inside `local-service/`, calling `POST /v1/transcribe` (`file_path`) for last-resort Groq Whisper v3 and `source_app: "obsidian"` on `/v1/ingest/event`.
* **Status:** Active
* **Provenance:** `[Explicit]` + `[Verified]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Rejected / Waived (Tombstones — Do Not Re-Propose):**
  * Spawning a Python helper subprocess from `host.js` (unnecessary runtime/IPC overhead on top of `yt-dlp.exe` and Node 20 `fetch`).
  * Posting `{ url, mode: 'transcribe_only', source_app: 'web-clipper-manager' }` to `RAG Manager` `/v1/ingest/media` (rejected: `/v1/ingest/media` requires a local `file_path`, rejects unknown `source_app` with HTTP 422, and indexes ephemeral temp audio into SQLite without returning transcript text).
  * Reading `%USERPROFILE%\.pentagram\ecosystem-secrets.json` (wrong path; canonical path is `ecosystem-registry.json` `paths.secretsFile` / `~/.local/share/ecosystem-secrets.json` with `Authorization: Bearer <tokens.ragManager>`).
* **Code Anchors:** `local-service/transcript.js :: fetchTranscript`, `local-service/pentagram.js :: notifyRagEvent`, `local-service/pentagram.js :: requestWhisperTier2`

---

## 2. Do-Not-Touch Engineering Landmines (Traps)

### Content Script Load Order
**NEVER** reorder, lazy-load or module-ise the entries in `CONTENT_FILES`; `globalThis.OC` is assembled by execution order.
* **Strict Rule:** **NEVER** reorder the `CONTENT_FILES` list and **NEVER** convert the content scripts to ES modules.
* **Why This Trap Exists:** MV3 content scripts cannot be ES modules and there is no bundler, so `lib.js` must run before `extract.js`. Reordering leaves `OC` half-defined and fails at capture time with an unhelpful "not a function", not at load time.
* **Protected Code Anchors:** `extension/src/background.js :: CONTENT_FILES`, `extension/src/content/lib.js :: OC`

### Never Leave The Debugger Attached
**NEVER** attach the debugger without a `finally` detach; a leaked session leaves a permanent banner and blocks the next capture.
* **Strict Rule:** **NEVER** call `chrome.debugger.attach` outside `withDebugger`, and never remove the `finally` block.
* **Why This Trap Exists:** An attached debugger shows an infobar, blocks attach for other operations, and prevents DevTools from opening normally. Attach also fails when DevTools is already open, so the code must fall back rather than throw.
* **Protected Code Anchors:** `extension/src/background.js :: withDebugger`, `extension/src/background.js :: captureFullPage`

### Path Traversal Guards
**NEVER** join a caller-supplied path to the vault without `assertInside`; the guard is the only thing between a bad path and the owner's filesystem.
* **Strict Rule:** **NEVER** bypass `assertInside` or `safeJoin`, including in a "quick fix" operation.
* **Why This Trap Exists:** The service trusts extension requests, but a malformed or hostile path containing `..` or a symlink would otherwise write outside the vault. A test covers it, so removing the guard fails the suite instead of silently weakening the boundary.
* **Protected Code Anchors:** `local-service/host.js :: assertInside`, `local-service/host.js :: safeJoin`, `local-service/host.js :: requireVault`

### Service Must Bind Loopback Only
**NEVER** bind the local service to `0.0.0.0` or widen its accepted origins; it would expose vault writes to the local network.
* **Strict Rule:** **NEVER** change the bind address away from `127.0.0.1`, and never accept a non-extension origin.
* **Why This Trap Exists:** The service writes files into the vault assuming it is unreachable from the network. Binding it more widely turns an unauthenticated file-write endpoint into a network service.
* **Protected Code Anchors:** `local-service/host.js :: startHttp`, `local-service/host.js :: ALLOWED_ORIGINS`

### Metadata Fetch Host Allowlist
**NEVER** add a host to `FETCH_JSON_ALLOWED_HOSTS` casually; the worker fetches with extension privileges.
* **Strict Rule:** **NEVER** widen the allowlist beyond the specific metadata endpoints a source needs, and never allow non-`https:` URLs.
* **Why This Trap Exists:** The worker's fetch bypasses page CORS. A user-influenced URL routed through it becomes a server-side request forgery primitive against loopback or internal hosts, so the hostname is checked against a fixed set before any request.
* **Protected Code Anchors:** `extension/src/background.js :: FETCH_JSON_ALLOWED_HOSTS`, `extension/src/background.js :: fetchJson`

### Omni Prefix Is Data Not Branding
**NEVER** rename the `omni-` prefix on note IDs or asset filenames; it is stored in every note and image name already in the vault.
* **Strict Rule:** **NEVER** change `id: omni-<hash>` or `omni-<hash>.<ext>` while renaming the product.
* **Why This Trap Exists:** The product was renamed to Web Clipper Manager, but the prefix also appears in already-written notes and attachment filenames. Changing it orphans every existing attachment and breaks "same page, same ID".
* **Protected Code Anchors:** `extension/src/lib/render.js :: clipId`, `extension/src/lib/render.js :: assetName`

### Editing Source Files With PowerShell Defaults
**NEVER** rewrite source files with `Set-Content` or `Out-File` defaults; Windows PowerShell decodes UTF-8 as ANSI and corrupts em dashes and arrows.
* **Strict Rule:** **NEVER** bulk-edit `.js`, `.html` or `.md` with a PowerShell read/write round trip unless it is explicitly UTF-8 without BOM. Use the editor/write tools.
* **Why This Trap Exists:** A rename pass turned `—` into `â€"` and `→` into `â†'` inside the service and added a BOM. The files still parse, so the damage only shows when a console message or UI string renders as garbage.
* **Protected Code Anchors:** `local-service/host.js :: opPickFolder`, `extension/src/content/lib.js :: OC.htmlToMarkdown`

### Adapters Must Not Emit Markdown
**NEVER** let a source adapter build note text; it must return data and leave every formatting decision to `renderNote`.
* **Strict Rule:** **NEVER** add frontmatter, callouts, filename logic or Obsidian syntax inside `extract.js`.
* **Why This Trap Exists:** The moment one adapter formats its own output, "the same format for every source" stops being true and every later format change becomes a hunt through four adapters.
* **Protected Code Anchors:** `extension/src/content/extract.js :: extractArticle`, `extension/src/lib/render.js :: renderNote`

### Renderer Follows Owner Decisions
**NEVER** re-introduce engagement callouts, per-source subfolder trees, or shelved/removed sources (such as Instagram or the shelved multi-account YouTube watch queue) against the owner's settled decisions.
* **Strict Rule:** **NEVER** add unsolicited format "enhancements". One configured folder, Quick Save or manual selection, no engagement callouts, one note per Telegram message, and one `Clip` -> `renderNote` path for YouTube.
* **Why This Trap Exists:** The owner settled these questions to keep personal knowledge management simple and focused on capture + Pentagram handoff. Improvised changes violate that intent and clutter the vault.
* **Protected Code Anchors:** `extension/src/lib/render.js :: renderNote`, `extension/src/lib/render.js :: attachmentDir`

### Rejected Features Are Not Easy Wins
**NEVER** re-propose Instagram, Bluesky, Mastodon, Hacker News, Notion, Logseq, Joplin, JSON/CSV export, Safari, Firefox, or the shelved multi-account watch queue without explicit owner approval.
* **Strict Rule:** **NEVER** add a source, format, destination or browser that `docs/PRODUCT.md` §4 lists as removed. If one genuinely seems necessary, ask first — do not add it and mention it afterwards.
* **Why This Trap Exists:** Each was considered and rejected by the owner. They look like quick wins and are not: each adds a permanent failure mode to a tool whose value is that it is small and finished.
* **Protected Code Anchors:** `extension/src/content/extract.js :: OC.detectSource`

### Facebook Extraction Is Heuristic
**NEVER** rewrite Facebook extraction to depend on generated class names; it scores structural candidates on purpose and still needs periodic maintenance.
* **Strict Rule:** **NEVER** target obfuscated Facebook class names or per-session `data-*` ids. Keep scoring on `[role=article]` structure.
* **Why This Trap Exists:** Facebook randomises class names, A/B tests layouts and serves expiring signed image URLs. Structural scoring survives those changes; it will still need maintenance every few months, and that is expected rather than a bug to engineer away.
* **Protected Code Anchors:** `extension/src/content/extract.js :: scoreFacebookArticle`, `extension/src/content/extract.js :: pickFacebookArticle`

### Storage Key Rename Breaks Settings
**NEVER** rename a key in `DEFAULTS` without a migration; saved configuration is keyed by those exact names.
* **Strict Rule:** **NEVER** rename an existing `DEFAULTS` key; add a new key or migrate the old value.
* **Why This Trap Exists:** Settings live in `chrome.storage.sync` under these literal names. Renaming does not rename stored data — it silently falls back to the default, so the vault path and folders appear to vanish.
* **Protected Code Anchors:** `extension/src/lib/settings.js :: DEFAULTS`, `extension/src/lib/settings.js :: getSettings`

### Windows Symlink Privilege In Tests
**NEVER** call `fs.symlinkSync(..., 'dir')` unconditionally on Windows; use `'junction'` on `win32`.
* **Strict Rule:** Always specify `process.platform === 'win32' ? 'junction' : 'dir'` when creating directory reparse points in tests.
* **Why This Trap Exists:** Windows needs Administrator rights or Developer Mode for standard directory symlinks and throws `EPERM`. NTFS junctions need no elevation and exercise the same `fs.realpathSync` traversal defence.
* **Protected Code Anchors:** `test/service-test.js :: fs.symlinkSync`

### Repeated Element IDs In Jsdom Selectors
**NEVER** use `#id` selectors inside `node.querySelector(...)` on third-party DOMs where pages repeat the same `id` attribute (such as YouTube comment nodes).
* **Strict Rule:** Always use attribute selectors (`[id="author-text"]`, `[id="content-text"]`, `[id="replies"]`) instead of `#id` when querying inside comment subtrees.
* **Why This Trap Exists:** Chromium's Blink matches within the subtree, whereas `jsdom`'s `nwsapi` engine resolves `#id` via `document.getElementById()` (returning only the first element in the document) and returns `null` for every subsequent comment node in `npm test`.
* **Protected Code Anchors:** `extension/src/content/extract.js :: harvestYouTubeComments`, `extension/src/content/extract.js :: extractCommentSnapshot`

### Uppercase Array Constants In A11y Test
**NEVER** declare non-DOM string arrays with `const UPPER_CASE = [...]` inside `popup.js` or `options.js`.
* **Strict Rule:** Reserve `const UPPER_CASE = [...]` in page scripts strictly for HTML element `id` lists; name non-DOM arrays in camelCase.
* **Why This Trap Exists:** The markup wiring test scans every `const [A-Z_]+ = [...]` literal and fails if any entry is not an element `id` in the corresponding HTML page.
* **Protected Code Anchors:** `test/a11y-check.js :: check`, `extension/src/pages/options.js :: TEXT_FIELDS`
