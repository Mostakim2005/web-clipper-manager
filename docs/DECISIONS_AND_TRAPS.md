# Architectural Decisions, Waivers & Landmines (`DECISIONS_AND_TRAPS.md`)
> **1-Line Summary:** Records the architectural pivots, the owner's settled format decisions, who made each choice, and the code areas that must never be "cleaned up". *(Full option tables and pivot diagrams live in `docs/modules/decision-rationale.md`; implementation anchors live in `docs/ARCHITECTURE.md`.)*

## 1. Architectural Decisions & Settled Choices

### [DECISION: Loopback-HTTP-Instead-Of-Native-Messaging] | Aliases: local service, 8787, native host, CreateProcess, stdio
> **1-Line Summary:** Vault writes go through a tiny local HTTP service rather than Chrome native messaging, because the native-host path could not be made reliable on Windows.
* **Links:** `[SUBSYSTEM: Loopback-Service-And-Vault-Writes]`, `[FEATURE: Obsidian-Vault-Writing]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** HTTP is reliable, `curl`-debuggable and has no 1 MB message cap; the native `.cmd` host did not launch dependably and a real `.exe` needed a toolchain. The `--stdio` escape hatch has since been removed.
* **Code Anchors:** `local-service/host.js :: startHttp`, `local-service/host.js :: dispatch`

### [DECISION: One-Clip-Object-One-Renderer] | Aliases: single model, same format, adapter boundary
> **1-Line Summary:** Adapters produce data, never Markdown; exactly one renderer turns that data into a note.
* **Links:** `[FEATURE: Single-Clip-Model-One-Renderer]`, `[TRAP: Adapters-Must-Not-Emit-Markdown]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** One `Clip` shape plus one `renderNote`, instead of six adapters each formatting their own notes. A format change then happens in one file, not six.
* **Code Anchors:** `extension/src/lib/render.js :: renderNote`, `extension/src/content/extract.js :: OC.extract`

### [DECISION: Image-Tokens-Resolved-Downstream] | Aliases: @@IMG:n@@, placeholders, token resolution
> **1-Line Summary:** The page-side extractor emits `@@IMG:n@@` placeholders and the privileged layer decides whether each becomes a wikilink, a relative path or a remote URL.
* **Links:** `[SUBSYSTEM: Clip-Model-And-Token-Pipeline]`, `[FEATURE: Image-Embed-Style]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Deferred resolution instead of page-side fetching, which cross-origin rules block and which would embed signing URLs that expire between capture and write.
* **Code Anchors:** `extension/src/content/lib.js :: OC.stashImages`, `extension/src/lib/render.js :: resolveBodyTokens`

### [DECISION: Hand-Rolled-YAML-Serializer] | Aliases: yamlScalar, frontmatter corruption, quoting, reserved words
> **1-Line Summary:** Frontmatter is serialised by a small hand-written function instead of a generic YAML library.
* **Links:** `[SUBSYSTEM: Note-Renderer]`, `[FEATURE: Stable-Note-Identity]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** A tiny `yamlScalar` that quotes reserved words and escapes embedded quotes, because a generic stringifier produced broken frontmatter on titles containing `:` and quote marks.
* **Code Anchors:** `extension/src/lib/render.js :: yamlScalar`

### [DECISION: Backup-Instead-Of-Overwrite] | Aliases: hand-edited note, timestamped backup, data loss
> **1-Line Summary:** If a note already exists, the service writes a timestamped backup before replacing it rather than merging or silently overwriting.
* **Links:** `[FEATURE: Duplicate-Note-Detection]`, `[SUBSYSTEM: Loopback-Service-And-Vault-Writes]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Silent overwrite destroys hand annotations; merging needs a diff policy that does not exist. A backup preserves both facts and still finishes the capture.
* **Code Anchors:** `local-service/host.js :: opSave`

### [DECISION: Asset-URI-As-Export-Contract] | Aliases: asset scheme, inlining, pdf images, archive images
> **1-Line Summary:** Exports reference images as `asset://name`, which the service resolves to real bytes for a PDF or a self-contained HTML file.
* **Links:** `[SUBSYSTEM: Asset-URI-Export-Contract]`, `[FEATURE: Self-Contained-HTML-Archive]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** One shared scheme instead of per-exporter image logic. Two paths would mean two sets of edge cases; one scheme is resolved and tested once.
* **Code Anchors:** `local-service/host.js :: inlineAssetRefs`, `extension/src/background.js :: renderArchiveHtml`

### [DECISION: Pinned-Extension-Identity] | Aliases: manifest key, extension id, deolmeei, storage
> **1-Line Summary:** The manifest carries a public key so the unpacked extension always receives the same ID, independent of its folder path.
* **Links:** `[FEATURE: Settings-And-Note-Shape-Options]`, `[TRAP: Storage-Key-Rename-Breaks-Settings]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** A path-derived ID changes whenever the folder moves, silently wiping settings and re-prompting for permissions.
* **Code Anchors:** `extension/manifest.json :: key`

### [DECISION: Accessibility-Asserted-In-Markup] | Aliases: a11y-check, accessible names, live regions, keyboard
> **1-Line Summary:** Accessibility is enforced by a test that parses the markup, not by visual inspection.
* **Links:** `[FEATURE: Accessible-Interface]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Eyeballing caught nothing and missed async status text with no live region. The test asserts names, labels, live regions, unique ids and script-to-markup wiring, and it has already caught a lost `aria-label`.
* **Code Anchors:** `test/a11y-check.js :: check`

### [DECISION: Obsidian-Note-Format-Settled-By-Owner] | Aliases: settled format, single clipping folder, quick save, no engagement
> **1-Line Summary:** On 2026-11-07 the owner settled the destination and note shape: one configured vault folder with Quick Save or manual selection, no engagement callouts, and one note per Telegram message.
* **Links:** `[FEATURE: Vault-Folder-Pickers-And-Quick-Save]`, `[FEATURE: Settings-And-Note-Shape-Options]`
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** A single configurable folder with a toggle, instead of per-source subfolder trees plus append/merge pipelines and metric callouts.
* **Code Anchors:** `extension/src/lib/render.js :: renderNote`, `extension/src/lib/render.js :: buildNoteFilename`

### [DECISION: Scope-Exclusion-YouTube] | Aliases: remove youtube, youtube out of scope, native embeds
> **1-Line Summary:** YouTube is explicitly out of scope because Obsidian already embeds video natively and the owner keeps a separate YouTube workflow.
* **Links:** `[TRAP: Rejected-Features-Are-Not-Easy-Wins]`
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** A transcript/chapter extractor would duplicate a workflow the owner already runs elsewhere. Only three hostname rules plus the article fallback exist, on purpose.
* **Code Anchors:** `extension/src/content/extract.js :: OC.detectSource`

### [DECISION: Telegram-One-Note-Per-Message] | Aliases: telegram note structure, single message note, t.me
> **1-Line Summary:** Telegram clips from public channel pages (`t.me/s/<channel>`) produce one note per message, preserving the one-capture-one-note pipeline.
* **Links:** `[WISHLIST: Telegram-Channel-Clipping]`, `[WISHLIST: Multi-Message-Telegram-Selection]`
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** A stateful channel-merge engine would need note mutation and concurrency guards. Per-message notes reuse the existing `Clip` and renderer unchanged.
* **Code Anchors:** `extension/src/content/extract.js :: OC.extract`

### [DECISION: Drop-Engagement-Counts] | Aliases: remove engagement, no upvotes, no likes, no reposts
> **1-Line Summary:** Upvotes, likes, reposts and the old engagement callout are dropped, and the renderer no longer has an engagement path at all.
* **Links:** `[TRAP: Renderer-Follows-Owner-Decisions]`, `[FEATURE: Twitter-X-Post-Clipping]`
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** Metrics age immediately and clutter a personal knowledge base; scraping them also added a fragile, constantly changing parse per source.
* **Code Anchors:** `extension/src/lib/render.js :: renderNote`

### [DECISION: Social-Posts-No-Comments-Policy] | Aliases: no comments facebook twitter, reddit optional comments
> **1-Line Summary:** Facebook and Twitter capture only post content, with no comments; Reddit comments stay optional and capped.
* **Links:** `[FEATURE: Facebook-Post-Clipping]`, `[FEATURE: Reddit-Thread-Clipping]`
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** Deep comment scraping breaks whenever the site changes and rarely earns its maintenance cost. Reddit's JSON view makes a bounded walk cheap, so it is kept behind a cap.
* **Code Anchors:** `extension/src/content/extract.js :: extractFacebook`, `extension/src/content/extract.js :: extractTwitter`, `extension/src/content/extract.js :: redditComments`

### [DECISION: Deliberately-Narrow-Scope] | Aliases: out of scope, rejected sources, no AI, no tagging
> **1-Line Summary:** Scope is five sources, four formats and two browsers, and the pruning is permanent rather than a phase.
* **Links:** `[TRAP: Rejected-Features-Are-Not-Easy-Wins]`
* **Decision Maker:** `[DECIDED BY: HUMAN]`
* **Chosen Over Rejected:** Adding whatever is easy turns five failure modes into twenty. The written removal table in `docs/PRODUCT.md` §4 is read before anything new is proposed.
* **Code Anchors:** `extension/src/content/extract.js :: OC.detectSource`

### [DECISION: On-Demand-Content-Script-Injection] | Aliases: scripting API, executeScript, manifest pruning, CONTENT_FILES
> **1-Line Summary:** Extraction scripts are injected with `chrome.scripting.executeScript` when a clip is requested, not declared to run on every tab at browser start.
* **Links:** `[SUBSYSTEM: Message-Routing-And-Command-Surface]`, `[TRAP: Content-Script-Load-Order]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Passive `<all_urls>` content scripts run in every tab and frame for pages that may never be clipped, wasting memory and CPU. The manifest now declares no content scripts at all.
* **Code Anchors:** `extension/src/background.js :: ensureContent`, `extension/src/background.js :: CONTENT_FILES`

### [DECISION: Local-Service-Origin-Pinning-And-Symlink-Guards] | Aliases: security hardening, origin pin, symlink guard, SSRF, token
> **1-Line Summary:** The local service accepts only extension origins (with an optional shared token) and resolves real paths, so symlink escapes and cross-origin hijacking are refused.
* **Links:** `[FEATURE: Local-Only-Privacy]`, `[TRAP: Service-Must-Bind-Loopback-Only]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Permissive CORS plus purely lexical `..` checks lets any web page call the service and a symlink walk past the vault boundary. Origins are pinned and `fs.realpathSync` validates the real target.
* **Code Anchors:** `local-service/host.js :: ALLOWED_ORIGINS`, `local-service/host.js :: resolveRealWithMissingTail`, `local-service/host.js :: assertInside`

### [DECISION: QoL-Surface-Shortcuts-Side-Panel-Duplicate-Check] | Aliases: phase 5, keyboard commands, side panel, opExists
> **1-Line Summary:** Keyboard commands, the side panel and a pre-save existence check were adopted as small quality-of-life additions that fit the existing pipeline.
* **Links:** `[FEATURE: Quick-Clip-Context-Menu-And-Shortcuts]`, `[FEATURE: Editable-Preview-Popup-And-Side-Panel]`, `[FEATURE: Duplicate-Note-Detection]`
* **Decision Maker:** `[DECIDED BY: AGENT - Approved by Human]`
* **Chosen Over Rejected:** Each addition reuses an existing message or service operation; none introduced a new note format, destination or stateful merge engine.
* **Code Anchors:** `extension/manifest.json :: commands`, `extension/src/pages/popup.js :: sidePanelBtn`, `local-service/host.js :: opExists`

---

## 2. Do-Not-Touch Engineering Landmines (Traps)

### [TRAP: Content-Script-Load-Order] | Aliases: globalThis.OC, classic scripts, CONTENT_FILES order, OC undefined
> **1-Line Summary:** **NEVER** reorder, lazy-load or module-ise the entries in `CONTENT_FILES`; `globalThis.OC` is assembled by execution order.
* **Links:** `[SUBSYSTEM: Source-Adapters]`, `[DECISION: On-Demand-Content-Script-Injection]`
* **Strict Rule:** **NEVER** reorder the `CONTENT_FILES` list and **NEVER** convert the content scripts to ES modules.
* **Why This Trap Exists:** MV3 content scripts cannot be ES modules and there is no bundler, so `lib.js` must run before `extract.js`. Reordering leaves `OC` half-defined and fails at capture time with an unhelpful "not a function", not at load time.
* **Protected Code Anchors:** `extension/src/background.js :: CONTENT_FILES`, `extension/src/content/lib.js :: OC`

### [TRAP: Never-Leave-The-Debugger-Attached] | Aliases: debugger banner, detach, DevTools conflict
> **1-Line Summary:** **NEVER** attach the debugger without a `finally` detach; a leaked session leaves a permanent banner and blocks the next capture.
* **Links:** `[SUBSYSTEM: Privileged-Capture-Via-Debugger]`
* **Strict Rule:** **NEVER** call `chrome.debugger.attach` outside `withDebugger`, and never remove the `finally` block.
* **Why This Trap Exists:** An attached debugger shows an infobar, blocks attach for other operations, and prevents DevTools from opening normally. Attach also fails when DevTools is already open, so the code must fall back rather than throw.
* **Protected Code Anchors:** `extension/src/background.js :: withDebugger`, `extension/src/background.js :: captureFullPage`

### [TRAP: Path-Traversal-Guards] | Aliases: assertInside, safeJoin, vault escape, dot dot, symlink
> **1-Line Summary:** **NEVER** join a caller-supplied path to the vault without `assertInside`; the guard is the only thing between a bad path and the owner's filesystem.
* **Links:** `[SUBSYSTEM: Loopback-Service-And-Vault-Writes]`
* **Strict Rule:** **NEVER** bypass `assertInside` or `safeJoin`, including in a "quick fix" operation.
* **Why This Trap Exists:** The service trusts extension requests, but a malformed or hostile path containing `..` or a symlink would otherwise write outside the vault. A test covers it, so removing the guard fails the suite instead of silently weakening the boundary.
* **Protected Code Anchors:** `local-service/host.js :: assertInside`, `local-service/host.js :: safeJoin`, `local-service/host.js :: requireVault`

### [TRAP: Service-Must-Bind-Loopback-Only] | Aliases: 0.0.0.0, localhost, network exposure, CORS
> **1-Line Summary:** **NEVER** bind the local service to `0.0.0.0` or widen its accepted origins; it would expose vault writes to the local network.
* **Links:** `[DECISION: Local-Service-Origin-Pinning-And-Symlink-Guards]`, `[FEATURE: Local-Only-Privacy]`
* **Strict Rule:** **NEVER** change the bind address away from `127.0.0.1`, and never accept a non-extension origin.
* **Why This Trap Exists:** The service writes files into the vault assuming it is unreachable from the network. Binding it more widely turns an unauthenticated file-write endpoint into a network service.
* **Protected Code Anchors:** `local-service/host.js :: startHttp`, `local-service/host.js :: ALLOWED_ORIGINS`

### [TRAP: Metadata-Fetch-Host-Allowlist] | Aliases: FETCH_JSON, SSRF, fxtwitter, reddit api, metadata fetch
> **1-Line Summary:** **NEVER** add a host to `FETCH_JSON_ALLOWED_HOSTS` casually; the worker fetches with extension privileges.
* **Links:** `[FEATURE: Twitter-X-Post-Clipping]`
* **Strict Rule:** **NEVER** widen the allowlist beyond the specific metadata endpoints a source needs, and never allow non-`https:` URLs.
* **Why This Trap Exists:** The worker's fetch bypasses page CORS. A user-influenced URL routed through it becomes a server-side request forgery primitive against loopback or internal hosts, so the hostname is checked against a fixed set before any request.
* **Protected Code Anchors:** `extension/src/background.js :: FETCH_JSON_ALLOWED_HOSTS`, `extension/src/background.js :: fetchJson`

### [TRAP: Omni-Prefix-Is-Data-Not-Branding] | Aliases: omni- hash, note id, asset filename, rename risk
> **1-Line Summary:** **NEVER** rename the `omni-` prefix on note IDs or asset filenames; it is stored in every note and image name already in the vault.
* **Links:** `[FEATURE: Stable-Note-Identity]`
* **Strict Rule:** **NEVER** change `id: omni-<hash>` or `omni-<hash>.<ext>` while renaming the product.
* **Why This Trap Exists:** The product was renamed to Web Clipper Manager, but the prefix also appears in already-written notes and attachment filenames. Changing it orphans every existing attachment and breaks "same page, same ID".
* **Protected Code Anchors:** `extension/src/lib/render.js :: clipId`, `extension/src/lib/render.js :: assetName`

### [TRAP: Editing-Source-Files-With-PowerShell-Defaults] | Aliases: encoding, BOM, mojibake, Set-Content, em dash
> **1-Line Summary:** **NEVER** rewrite source files with `Set-Content` or `Out-File` defaults; Windows PowerShell decodes UTF-8 as ANSI and corrupts em dashes and arrows.
* **Links:** `[SUBSYSTEM: Loopback-Service-And-Vault-Writes]`
* **Strict Rule:** **NEVER** bulk-edit `.js`, `.html` or `.md` with a PowerShell read/write round trip unless it is explicitly UTF-8 without BOM. Use the editor/write tools.
* **Why This Trap Exists:** A rename pass turned `—` into `â€"` and `→` into `â†'` inside the service and added a BOM. The files still parse, so the damage only shows when a console message or UI string renders as garbage.
* **Protected Code Anchors:** `local-service/host.js :: opPickFolder`, `extension/src/content/lib.js :: OC.htmlToMarkdown`

### [TRAP: Adapters-Must-Not-Emit-Markdown] | Aliases: formatting in extractor, drift, one renderer
> **1-Line Summary:** **NEVER** let a source adapter build note text; it must return data and leave every formatting decision to `renderNote`.
* **Links:** `[FEATURE: Single-Clip-Model-One-Renderer]`, `[DECISION: One-Clip-Object-One-Renderer]`
* **Strict Rule:** **NEVER** add frontmatter, callouts, filename logic or Obsidian syntax inside `extract.js`.
* **Why This Trap Exists:** The moment one adapter formats its own output, "the same format for every source" stops being true and every later format change becomes a hunt through four adapters.
* **Protected Code Anchors:** `extension/src/content/extract.js :: extractArticle`, `extension/src/lib/render.js :: renderNote`

### [TRAP: Renderer-Follows-Owner-Decisions] | Aliases: format rules, do not redesign, single clipping folder, drop engagement
> **1-Line Summary:** **NEVER** re-introduce engagement callouts, per-source subfolder trees or YouTube adapters against the owner's settled decisions.
* **Links:** `[DECISION: Obsidian-Note-Format-Settled-By-Owner]`, `[DECISION: Drop-Engagement-Counts]`
* **Strict Rule:** **NEVER** add unsolicited format "enhancements". One configured folder, Quick Save or manual selection, no engagement callouts, one note per Telegram message.
* **Why This Trap Exists:** The owner settled these questions on 2026-11-07 to keep personal knowledge management simple. Improvised changes violate that intent and clutter the vault.
* **Protected Code Anchors:** `extension/src/lib/render.js :: renderNote`, `extension/src/lib/render.js :: attachmentDir`

### [TRAP: Rejected-Features-Are-Not-Easy-Wins] | Aliases: youtube, bluesky, mastodon, notion, json export, scope creep
> **1-Line Summary:** **NEVER** re-propose YouTube, Bluesky, Mastodon, Hacker News, Notion, Logseq, Joplin, JSON/CSV export, Safari, Firefox or the automation layer.
* **Links:** `[DECISION: Deliberately-Narrow-Scope]`
* **Strict Rule:** **NEVER** add a source, format, destination or browser that `docs/PRODUCT.md` §4 lists as removed. If one genuinely seems necessary, ask first — do not add it and mention it afterwards.
* **Why This Trap Exists:** Each was considered and rejected by the owner. They look like quick wins and are not: each adds a permanent failure mode to a tool whose value is that it is small and finished.
* **Protected Code Anchors:** `extension/src/content/extract.js :: OC.detectSource`

### [TRAP: Facebook-Extraction-Is-Heuristic] | Aliases: facebook breaks, internal class names, gallery order
> **1-Line Summary:** **NEVER** rewrite Facebook extraction to depend on generated class names; it scores structural candidates on purpose and still needs periodic maintenance.
* **Links:** `[FEATURE: Facebook-Post-Clipping]`
* **Strict Rule:** **NEVER** target obfuscated Facebook class names or per-session `data-*` ids. Keep scoring on `[role=article]` structure.
* **Why This Trap Exists:** Facebook randomises class names, A/B tests layouts and serves expiring signed image URLs. Structural scoring survives those changes; it will still need maintenance every few months, and that is expected rather than a bug to engineer away.
* **Protected Code Anchors:** `extension/src/content/extract.js :: scoreFacebookArticle`, `extension/src/content/extract.js :: pickFacebookArticle`

### [TRAP: Storage-Key-Rename-Breaks-Settings] | Aliases: settings keys, chrome.storage, defaults mismatch
> **1-Line Summary:** **NEVER** rename a key in `DEFAULTS` without a migration; saved configuration is keyed by those exact names.
* **Links:** `[FEATURE: Settings-And-Note-Shape-Options]`, `[DECISION: Pinned-Extension-Identity]`
* **Strict Rule:** **NEVER** rename an existing `DEFAULTS` key; add a new key or migrate the old value.
* **Why This Trap Exists:** Settings live in `chrome.storage.sync` under these literal names. Renaming does not rename stored data — it silently falls back to the default, so the vault path and folders appear to vanish.
* **Protected Code Anchors:** `extension/src/lib/settings.js :: DEFAULTS`, `extension/src/lib/settings.js :: getSettings`

### [TRAP: Windows-Symlink-Privilege-In-Tests] | Aliases: symlink EPERM, directory junction, win32 symlinkSync
> **1-Line Summary:** **NEVER** call `fs.symlinkSync(..., 'dir')` unconditionally on Windows; use `'junction'` on `win32`.
* **Links:** `[DECISION: Local-Service-Origin-Pinning-And-Symlink-Guards]`
* **Strict Rule:** Always specify `process.platform === 'win32' ? 'junction' : 'dir'` when creating directory reparse points in tests.
* **Why This Trap Exists:** Windows needs Administrator rights or Developer Mode for standard directory symlinks and throws `EPERM`. NTFS junctions need no elevation and exercise the same `fs.realpathSync` traversal defence.
* **Protected Code Anchors:** `test/service-test.js :: fs.symlinkSync`
