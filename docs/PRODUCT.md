# Product Intent & Feature Map (`PRODUCT.md`)
> **1-Line Summary:** Permanent source of truth for what Web Clipper Manager must do and feel like, linking every active feature to its architecture flow, trap guards, and verification command. *(Implementation code anchors live in `docs/ARCHITECTURE.md`.)*

## 1. Core Vision & User Experience Intent
* **What This App Does (Plain English):** It takes the page you are looking at — an article, a Facebook post, a Twitter/X post, a Reddit thread, a highlighted passage, and next a Telegram channel message — and saves it into Obsidian as one note in one consistent shape, with a stable ID, images, author, date and links. The same capture can also leave as a PDF, a full-page PNG/JPEG, or a single self-contained HTML file.
* **Who It Is For:** One person, one Obsidian vault, one configured default folder (`Web Clipper Manager` or `Web Clipping`). It is not a product for a market and it needs no onboarding.
* **How It Must Feel to Use:** Click, glance at the preview, save. Quick Save drops a clip straight into the configured folder; turning it off lets the owner pick any vault folder for that clip. No account, no sign-in, no telemetry, no cloud round-trip. When the local service is not running the tool degrades politely instead of failing — it still previews and still exports Markdown, and says plainly which parts are unavailable. A note is never silently half-written and never silently overwritten.
* **What It Deliberately Is Not:** The clipper's job ends when the note is written. Search, tagging, collections, highlights, reading status, filing, YouTube archiving and AI all happen downstream in the owner's own workflow.

## 2. Active Features (Do Not Break)

### [FEATURE: Single-Clip-Model-One-Renderer] | Aliases: same format, one note shape, Clip object, adapter, normalised
> **1-Line Summary:** Every source is converted into one identical `Clip` object and rendered by exactly one renderer, which is what makes "same format for every source" true rather than aspirational.
* **Links:** `[FLOW: Article-To-Note]`, `[SUBSYSTEM: Clip-Model-And-Token-Pipeline]`, `[TRAP: Adapters-Must-Not-Emit-Markdown]`
* **User Intention (Non-Negotiable):** A Reddit thread and a Twitter post must land in the vault looking like siblings. Adding a source must cost one adapter, never a second renderer.
* **Visual / UI Behavior:** Invisible by design; it shows up as identical frontmatter shape and callout structure whatever the source.
* **Verified By:** `npm test` — the same fixture set is rendered through the single `renderNote` path.

### [FEATURE: Web-Article-Clipping] | Aliases: Readability, blog post, news article, main content
> **1-Line Summary:** Pulls the readable body out of any article page, dropping menus, ads and comments.
* **Links:** `[FLOW: Article-To-Note]`, `[SUBSYSTEM: Source-Adapters]`, `[TRAP: Adapters-Must-Not-Emit-Markdown]`
* **User Intention (Non-Negotiable):** Title, author, date, body, images, code blocks, lists and quotes survive; page furniture does not.
* **Visual / UI Behavior:** Appears in the popup preview as clean Markdown the owner can edit before saving.
* **Verified By:** `test/run-tests.js :: check` — runs the real Readability + Turndown pipeline against `test/fixtures/article.html`.

### [FEATURE: Facebook-Post-Clipping] | Aliases: FB, author, profile name, full text, photos
> **1-Line Summary:** Captures a single Facebook post's author name, profile name, post URL, full body text and images, with no comments.
* **Links:** `[FLOW: Social-Post-To-Note]`, `[TRAP: Facebook-Extraction-Is-Heuristic]`
* **User Intention (Non-Negotiable):** Only the post the owner is looking at — full text, author, profile name, post link and photos. Outbound links that Facebook redirects are unwrapped.
* **Visual / UI Behavior:** Same popup preview as every other source. Multi-photo posts arrive as individual images.
* **Verified By:** `test/run-tests.js :: check` against `test/fixtures/facebook.html`.

### [FEATURE: Twitter-X-Post-Clipping] | Aliases: tweet, X, account name, full text, original link, photos
> **1-Line Summary:** Captures a post's author name, handle, full text, original post link and highest-resolution images, with no comments or engagement counts.
* **Links:** `[FLOW: Social-Post-To-Note]`, `[TRAP: Metadata-Fetch-Host-Allowlist]`
* **User Intention (Non-Negotiable):** Highest available image resolution. When the optional FxTwitter metadata route is unavailable or disabled, the visible page is used instead.
* **Visual / UI Behavior:** Clean text and media preview; a fallback capture adds a capture-notes callout instead of failing.
* **Verified By:** `test/run-tests.js :: check` against `test/fixtures/twitter.html`.

### [FEATURE: Reddit-Thread-Clipping] | Aliases: subreddit, gallery, post text, optional comments
> **1-Line Summary:** Captures a Reddit post with its gallery images and optional top comments, capped at 25 branches and reported when truncated.
* **Links:** `[FLOW: Social-Post-To-Note]`, `[SUBSYSTEM: Source-Adapters]`
* **User Intention (Non-Negotiable):** Post title, author, URL, gallery images and body text. Comments are optional and capped so they never become the reason a clip fails.
* **Visual / UI Behavior:** Headings per comment branch in the preview; truncation is stated in the partial-capture callout.
* **Verified By:** `test/run-tests.js :: check` — Reddit adapter and comment-walk behaviour.

### [FEATURE: Selection-Clipping] | Aliases: clip selection, highlight to clip, selected text, right-click selection
> **1-Line Summary:** Right-clicking a page with text selected clips only that selection into the same note format, using the same renderer.
* **Links:** `[FLOW: Selection-Clip]`, `[SUBSYSTEM: Source-Adapters]`
* **User Intention (Non-Negotiable):** Capture just the paragraphs that matter without the surrounding page furniture. A selection clip is `kind: selection`, so it is distinguishable downstream.
* **Visual / UI Behavior:** Context-menu entry `Clip selection with Web Clipper Manager`; there is no popup button and no preview step — it saves silently like a quick clip.
* **Verified By:** Manual only — select text, right-click, choose the selection entry. No automated test covers this branch yet.

### [FEATURE: Stable-Note-Identity] | Aliases: omni id, hash, dedupe key, same page same note
> **1-Line Summary:** Every note carries `id: omni-<hash of the canonical URL>`, so the same page always produces the same ID.
* **Links:** `[SUBSYSTEM: Note-Renderer]`, `[TRAP: Omni-Prefix-Is-Data-Not-Branding]`
* **User Intention (Non-Negotiable):** Re-clipping the same page must be recognisably the same note downstream. The ID is a stable handle for Dataview, Bases and future dedupe.
* **Visual / UI Behavior:** An `id:` line in the frontmatter, hideable in Options.
* **Verified By:** `test/run-tests.js :: check` asserts `id: omni-…` is present, and absent when disabled.

### [FEATURE: Obsidian-Vault-Writing] | Aliases: save to vault, local service, loopback, 8787, write note
> **1-Line Summary:** Writes the finished note into the Obsidian vault through a small service on this machine, backing up any hand-edited file instead of overwriting it.
* **Links:** `[SUBSYSTEM: Loopback-Service-And-Vault-Writes]`, `[TRAP: Path-Traversal-Guards]`
* **User Intention (Non-Negotiable):** Silent data loss is unacceptable. If the target note was edited by hand, a timestamped backup is written first. A path that tries to leave the vault is refused.
* **Visual / UI Behavior:** "Save to vault" in the popup and a silent clip from the context menu; a status line reports the exact path written.
* **Verified By:** `test/service-test.js :: check` — save, backup, and traversal-rejection assertions.

### [FEATURE: Vault-Folder-Pickers-And-Quick-Save] | Aliases: browse, folder dialog, choose vault, quick save, web clipping folder
> **1-Line Summary:** Native folder dialogs configure the vault and default clipping folder, with a toggleable Quick Save mode or manual per-clip folder selection.
* **Links:** `[DECISION: Obsidian-Note-Format-Settled-By-Owner]`, `[SUBSYSTEM: Loopback-Service-And-Vault-Writes]`
* **User Intention (Non-Negotiable):** With Quick Save on, clips land instantly in the configured folder. With it off, the owner can choose a specific folder inside the vault for that clip.
* **Visual / UI Behavior:** Quick Save toggle in the popup; `Browse…` buttons in Options for the vault and both folders.
* **Verified By:** `test/a11y-check.js :: check` — its generic control-label assertion covers the Quick Save toggle and both folder fields.

### [FEATURE: Attachment-Placement-Layouts] | Aliases: assets folder, image location, collocated, per-note folder
> **1-Line Summary:** Images can live in one shared attachments folder, in a subfolder beside each note's folder, or next to the note itself.
* **Links:** `[SUBSYSTEM: Note-Renderer]`
* **User Intention (Non-Negotiable):** The owner's vault convention decides where images go, not the tool. Switching the mode must not break existing notes.
* **Visual / UI Behavior:** An attachment-mode choice plus a folder field in Options.
* **Verified By:** `test/run-tests.js :: check` — relative-path assertions for each attachment mode.

### [FEATURE: Image-Embed-Style] | Aliases: wikilink, markdown embed, width, ![[ ]]
> **1-Line Summary:** Images are embedded either as Obsidian wikilinks (optionally with a width) or as standard Markdown image links.
* **Links:** `[SUBSYSTEM: Clip-Model-And-Token-Pipeline]`, `[DECISION: Image-Tokens-Resolved-Downstream]`
* **User Intention (Non-Negotiable):** Wikilinks must resolve from anywhere in the vault; standard Markdown must resolve relative to the note for portability outside Obsidian.
* **Visual / UI Behavior:** Embed-style choice and a width value in Options.
* **Verified By:** `test/run-tests.js :: check` — asserts both `![[…|320]]` and `![](../_assets/…)` output.

### [FEATURE: Note-PDF-Export] | Aliases: print note, A4, pdf of the note
> **1-Line Summary:** Renders the captured note as a clean A4 PDF with its images inlined.
* **Links:** `[FLOW: Export-To-PDF-And-HTML]`, `[SUBSYSTEM: Asset-URI-Export-Contract]`
* **User Intention (Non-Negotiable):** The PDF must look like the note, not like the web page, and must open on a machine with no access to the vault.
* **Visual / UI Behavior:** A `PDF` button in the popup.
* **Verified By:** `npm run test:pdf` — a real PDF from the installed browser.

### [FEATURE: Live-Page-PDF-Export] | Aliases: page pdf, print page, printToPDF
> **1-Line Summary:** Prints the live page exactly as it renders, through the browser's own print pipeline.
* **Links:** `[FLOW: Export-To-PDF-And-HTML]`, `[SUBSYSTEM: Privileged-Capture-Via-Debugger]`
* **User Intention (Non-Negotiable):** Sometimes the page layout is the thing worth keeping, so this path must not go through the Markdown renderer at all.
* **Visual / UI Behavior:** A `Page PDF` button; the browser briefly shows a debugging banner.
* **Verified By:** `npm run test:pdf` covers the print pipeline the service shares.

### [FEATURE: Full-Page-Screenshot] | Aliases: png, jpeg, capture beyond viewport, long screenshot
> **1-Line Summary:** Saves the entire page — not just the visible viewport — as a PNG or JPEG, capped at a documented height and reported when cut.
* **Links:** `[SUBSYSTEM: Privileged-Capture-Via-Debugger]`, `[TRAP: Never-Leave-The-Debugger-Attached]`
* **User Intention (Non-Negotiable):** A screenshot of what the owner actually wants archived. Pages too tall to render are capped and the note says so rather than failing.
* **Visual / UI Behavior:** An `IMG` button; format chosen in Options.
* **Verified By:** `test/syntax-check.js :: walk` confirms the capture path stays parseable and referenced; runtime behaviour needs the manual unpacked-load check.

### [FEATURE: Self-Contained-HTML-Archive] | Aliases: single file html, inline images, portable archive
> **1-Line Summary:** Writes one portable `.html` file with every image embedded, so it opens correctly years later with no asset folder.
* **Links:** `[FLOW: Export-To-PDF-And-HTML]`, `[DECISION: Asset-URI-As-Export-Contract]`
* **User Intention (Non-Negotiable):** The archive must survive the vault being moved, the service being off, and the original URLs expiring.
* **Visual / UI Behavior:** An `HTML` button; assets are inlined by the service, or left as remote URLs with a visible notice when the service is off.
* **Verified By:** `test/service-test.js :: check` — HTML inlining assertions.

### [FEATURE: Markdown-Download-And-Clipboard] | Aliases: .md file, copy markdown, save locally
> **1-Line Summary:** The note can leave as a downloaded `.md` file or straight onto the clipboard, with no service and no vault configured.
* **Links:** `[SUBSYSTEM: Three-Tier-Degradation]`
* **User Intention (Non-Negotiable):** This is the floor of the product. With nothing else installed or configured, the tool still produces usable Markdown.
* **Visual / UI Behavior:** `.md` and `Copy` buttons in the popup.
* **Verified By:** `test/a11y-check.js :: check` — the `.md` and `Copy` controls stay labelled and wired.

### [FEATURE: Quick-Clip-Context-Menu-And-Shortcuts] | Aliases: right click, silent clip, badge, keyboard shortcut, hotkey
> **1-Line Summary:** Right-clicking or pressing `Alt+Shift+S` clips the page silently using saved settings, without opening the popup.
* **Links:** `[FLOW: Quick-Clip-And-Context-Menu]`, `[SUBSYSTEM: Message-Routing-And-Command-Surface]`
* **User Intention (Non-Negotiable):** The fast path must stay fast: no dialog, no preview, no confirmation — just the note, with success or failure on the toolbar badge.
* **Visual / UI Behavior:** `Clip page with Web Clipper Manager` in the context menu; `Alt+Shift+C` opens the popup, `Alt+Shift+S` quick-clips. Shortcuts are rebindable in the browser's own extension-shortcuts page.
* **Verified By:** `test/syntax-check.js :: walk` — manifest command declarations resolve; runtime shortcut behaviour needs the manual unpacked-load check.

### [FEATURE: Editable-Preview-Popup-And-Side-Panel] | Aliases: preview, edit before saving, markdown editor, side panel, reader view
> **1-Line Summary:** The popup shows the finished note as editable Markdown, and the same page can open in a persistent side panel that survives outside clicks.
* **Links:** `[SUBSYSTEM: Message-Routing-And-Command-Surface]`
* **User Intention (Non-Negotiable):** The capture is a draft, not a verdict. Whatever is in the box is what gets saved. The side panel keeps the tool open during long reading sessions.
* **Visual / UI Behavior:** Source badge, destination path, Markdown editor, export buttons and a side-panel button in one pane.
* **Verified By:** `test/a11y-check.js :: check` — both pages parse, keep unique ids, and every id the script looks up still exists.

### [FEATURE: Settings-And-Note-Shape-Options] | Aliases: options page, settings, filename template, toggles
> **1-Line Summary:** One options page controls the vault, folders, filename template, attachment mode, embed style, and which callouts and ID appear in the note.
* **Links:** `[TRAP: Storage-Key-Rename-Breaks-Settings]`, `[SUBSYSTEM: Note-Renderer]`
* **User Intention (Non-Negotiable):** Every choice that changes the emitted note must be visible and reversible in one place.
* **Visual / UI Behavior:** Reachable from the popup's gear; includes a "Test write" that proves the vault path works.
* **Verified By:** `test/a11y-check.js :: check` — every settings control has a name and a matching field.

### [FEATURE: Accessible-Interface] | Aliases: a11y, keyboard, screen reader, focus ring, WCAG
> **1-Line Summary:** Both pages are operable by keyboard and screen reader, and that is enforced by a test rather than checked by eye.
* **Links:** `[DECISION: Accessibility-Asserted-In-Markup]`
* **User Intention (Non-Negotiable):** Every control has a name, every async status is announced, focus is always visible. A regression here is a bug, not a polish item.
* **Visual / UI Behavior:** 2px focus rings, labelled controls, live regions for status and errors, reduced motion respected.
* **Verified By:** `test/a11y-check.js :: check`.

### [FEATURE: Local-Only-Privacy] | Aliases: offline, no telemetry, no account, private
> **1-Line Summary:** Nothing leaves this machine: no accounts, no analytics, no cloud service, no remote code.
* **Links:** `[DECISION: Local-Service-Origin-Pinning-And-Symlink-Guards]`, `[TRAP: Service-Must-Bind-Loopback-Only]`
* **User Intention (Non-Negotiable):** Captures may contain private posts. The only outbound traffic is the page's own image requests plus the two allowlisted metadata hosts.
* **Visual / UI Behavior:** Invisible; the absence of a login screen is the feature.
* **Verified By:** `test/service-test.js :: check` — origin and traversal guards; `npm run test:all` for the rest.

### [FEATURE: Graceful-Degradation] | Aliases: partial capture, warning callout, works without service
> **1-Line Summary:** When something is missing — no service, a failed image, a truncated thread — the note still renders and states precisely what was lost.
* **Links:** `[SUBSYSTEM: Three-Tier-Degradation]`
* **User Intention (Non-Negotiable):** A partial note that admits it is partial beats a blank note or a silent failure.
* **Visual / UI Behavior:** `> [!warning] Partial capture` and `> [!note]- Capture notes` callouts in the note.
* **Verified By:** `test/run-tests.js :: check` — completeness and callout rendering.

### [FEATURE: Duplicate-Note-Detection] | Aliases: opExists, existing note warning, overwrite prompt
> **1-Line Summary:** The extension asks the service whether the target note already exists and warns before writing over it.
* **Links:** `[SUBSYSTEM: Loopback-Service-And-Vault-Writes]`, `[DECISION: Backup-Instead-Of-Overwrite]`
* **User Intention (Non-Negotiable):** Prevent accidental overwrites while keeping the backup snapshot as the safety net.
* **Visual / UI Behavior:** A warning in the popup naming the existing note before the owner confirms the save.
* **Verified By:** `test/service-test.js :: check` — `exists` op and backup assertions.

## 3. Planned Features & App-Merge Wishlist

### [WISHLIST: Telegram-Channel-Clipping] | Aliases: telegram, t.me, public channel, message id
> **1-Line Summary:** Capture a single message from a public Telegram channel page (`t.me/s/<channel>`) into the same note format.
* **Links:** `[SUBSYSTEM: Source-Adapters]`, `[DECISION: Telegram-One-Note-Per-Message]`
* **User Intention:** One note per message, matching every other source. Public channel pages only — no login and no chat export.

### [WISHLIST: Multi-Message-Telegram-Selection] | Aliases: batch telegram, several messages, channel range
> **1-Line Summary:** Optionally clip several adjacent Telegram messages in one action, each still becoming its own note.
* **Links:** `[DECISION: Telegram-One-Note-Per-Message]`
* **User Intention:** Useful for a burst of short posts, without ever merging them into one mutable channel note.

### [WISHLIST: Element-Picker-And-Element-Screenshot] | Aliases: click to capture, hover overlay, subtree
> **1-Line Summary:** Hover to highlight one part of a page, then capture just that part as Markdown or as an image.
* **Links:** `[SUBSYSTEM: Source-Adapters]`, `[FLOW: Selection-Clip]`
* **User Intention:** For pages where the useful content is one block rather than the whole document.

### [WISHLIST: Shadow-DOM-And-Iframe-Capture] | Aliases: web components, nested frames, missing content
> **1-Line Summary:** Reach content inside shadow roots or iframes, which the extractors currently cannot see.
* **Links:** `[SUBSYSTEM: Clip-Model-And-Token-Pipeline]`
* **User Intention:** Some modern sites render their article body where the extractor cannot look.

### [WISHLIST: Paywall-And-Login-Detection] | Aliases: blocked page, subscribe wall, not logged in
> **1-Line Summary:** Recognise that a page is a wall rather than an article, and say so instead of saving a stub.
* **Links:** `[SUBSYSTEM: Three-Tier-Degradation]`
* **User Intention:** A clear "this page is paywalled" beats a note containing three paragraphs and an advert.

## 4. Deliberately Removed — Do Not Re-Add

These were considered and cut by the owner. They are not easy wins, and they must not reappear in a roadmap or a `[WISHLIST]` entry.

| Category | Removed | Why |
|---|---|---|
| Sources | YouTube, Bluesky, Mastodon, Hacker News, LinkedIn, Instagram, Threads, WhatsApp, Slack, Discord | YouTube has native Obsidian embed support and a separate owner workflow; the rest are not used by the owner |
| Metrics & callouts | Upvotes, likes, reposts, engagement callouts | Ephemeral clutter; filing and reading is done manually downstream |
| Comments | Facebook/Twitter comments; Reddit capped and optional | Comment scraping is fragile and low-value; author, text and media take priority |
| Output formats | JSON, CSV, EPUB, DOCX, WARC, MHTML, Notion, Logseq, Joplin, Zotero/BibTeX | This is a clipper, not an export pipeline. Four formats only |
| Destinations | WebDAV, S3, Git, Obsidian URI | One local vault, one path |
| Organisation | Search, tags, collections, smart folders, highlights, reading status, duplicate clusters, link-rot checks, vault encryption | Done in-house downstream; building it here splits the source of truth |
| Automation & AI | REST API, CLI, webhooks, MCP server, summarising, auto-tagging, semantic search, template authoring | The owner does this in-house |
| Browsers | Safari, Firefox | Edge and Chrome only |
| Localisation | i18n, RTL | Single user, single language |
| Capture extras | Batch-all-tabs, auto-clip rules, page watch/diff, mobile share sheet | These are automation, which is out of scope |

## 5. Related Documents
* **How it is built, and every code anchor:** `docs/ARCHITECTURE.md`
* **Why it is built that way, and what not to touch:** `docs/DECISIONS_AND_TRAPS.md`
* **User-facing install and usage:** `README.md`
* **Visual dashboard (outside `docs/` on purpose):** `preview/visual-guide.html`
