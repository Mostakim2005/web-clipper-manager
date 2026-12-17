# Product Intent & Feature Map (`PRODUCT.md`)
Permanent source of truth for what Web Clipper Manager must do and feel like, linking every active feature to its architecture flow, trap guards, and verification command. *(Implementation code anchors live in `docs/ARCHITECTURE.md`.)*

## 1. Core Vision & User Experience Intent
* **What This App Does (Plain English):** It takes the page you are looking at — an article (including Wikipedia/general web), a Facebook post/video/reel, a Twitter/X post, a Reddit thread, a YouTube video (metadata + thumbnail + transcript), a highlighted passage, and next a Telegram channel message — and saves it into Obsidian as one note in one consistent shape, with a stable ID (`omni-...` / `xref_id`), images, author, date, links, and optional selected comments or transcripts. The same capture can also leave as a PDF, a full-page PNG/JPEG, or a single self-contained HTML file.
* **Who It Is For:** One person, one Obsidian vault, one configured default folder (`Web Clipper Manager` or `Web Clipping`). It is not a product for a market and it needs no onboarding.
* **How It Must Feel to Use:** Click, glance at the preview, save. Quick Save drops a clip straight into the configured folder; turning it off lets the owner pick any vault folder for that clip. No account, no sign-in, no telemetry, no cloud round-trip. When the local service is not running the tool degrades politely instead of failing — it still previews and still exports Markdown, and says plainly which parts are unavailable. A note is never silently half-written and never silently overwritten.
* **What It Deliberately Is Not (Boundary With Pentagram Ecosystem):** The clipper's job is clean capture, local asset/transcript acquisition, and optional handoff into the local Pentagram ecosystem (`RAG Manager` `:27130` for indexing and last-resort Groq Whisper v3 transcription, `Obsidian`, `DeepTutor`). Downstream search, tagging, collections, reading status, and AI summarization happen in those downstream apps.

## 2. Active Features (Do Not Break)

### Single Clip Model One Renderer
Every source is converted into one identical `Clip` object and rendered by exactly one renderer, which is what makes "same format for every source" true rather than aspirational.
* **User Intention (Non-Negotiable):** A Reddit thread and a Twitter post must land in the vault looking like siblings. Adding a source must cost one adapter, never a second renderer.
* **Visual / UI Behavior:** Invisible by design; it shows up as identical frontmatter shape and callout structure whatever the source.
* **Verified By:** `npm test` — the same fixture set is rendered through the single `renderNote` path.

### Web Article Clipping
Pulls the readable body out of any article page, dropping menus, ads and comments.
* **User Intention (Non-Negotiable):** Title, author, date, body, images, code blocks, lists and quotes survive; page furniture does not.
* **Visual / UI Behavior:** Appears in the popup preview as clean Markdown the owner can edit before saving.
* **Verified By:** `test/run-tests.js :: check` — runs the real Readability + Turndown pipeline against `test/fixtures/article.html`.

### Facebook Post Video And Reel Clipping
Captures a single Facebook post, video, or reel with its resolved clean permalink, author name, profile link, optional text/images (for posts) or poster thumbnail (for videos/reels), with no bulk comments.
* **User Intention (Non-Negotiable):** Only the post/video/reel the owner is looking at — clean permalink (without feed tracking params), author, profile name, and photos for normal posts or link + metadata without downloading video binaries for videos/reels. Outbound links that Facebook redirects are unwrapped.
* **Visual / UI Behavior:** Same popup preview as every other source. Captionless reels and videos capture cleanly without throwing on missing body text; loaded comments can be picked selectively.
* **Verified By:** `test/run-tests.js :: check` against `test/fixtures/facebook.html` and `test/fixtures/facebook-reel.html`.

### Twitter X Post Clipping
Captures a post's author name, handle, full text, original post link, highest-resolution images, and video metadata, with no comments or engagement counts.
* **User Intention (Non-Negotiable):** Highest available image resolution and canonical `x.com` status URL. When the optional FxTwitter metadata route is unavailable or disabled, the visible page is used instead, including textless video tweets.
* **Visual / UI Behavior:** Clean text and media preview; a fallback capture adds a capture-notes callout instead of failing.
* **Verified By:** `test/run-tests.js :: check` against `test/fixtures/twitter.html` and `test/fixtures/twitter-video.html`.

### Reddit Thread Clipping
Captures a Reddit post with its gallery images, optional user-selected comment branches, and DOM fallback (`shreddit-post` / `.thing.link`) when `.json` returns 403/429.
* **User Intention (Non-Negotiable):** Post title, author, URL, gallery images and body text. Comments are captured as structured candidates so the owner selects only the branches worth keeping, never failing or bloating the note.
* **Visual / UI Behavior:** Collapsible comment checklist (plus on-page picker) in the popup; selected comments render under `## Selected Comments`.
* **Verified By:** `test/run-tests.js :: check` — Reddit JSON, DOM fallback (`test/fixtures/reddit-dom.html`), and selected comment rendering.

### YouTube Direct Clip And 2 Tier Transcripts
Captures a YouTube video (`/watch`, `youtu.be/`, `/shorts/`, `/live/`) through the single `Clip` → `renderNote` pipeline: canonical URL, title, channel/author, duration, thumbnail, description, optional selected comments, and automatic transcript extraction.
* **User Intention (Non-Negotiable):** Tier 1 always tries native/auto subtitles first via `yt-dlp.exe` (`--skip-download --write-subs --write-auto-subs`) with zero audio download and zero quota cost; Tier 2 Groq Whisper v3 (`RAG Manager` `:27130`) is strictly an explicit two-click last resort when no captions exist.
* **Visual / UI Behavior:** Transcript status bar in the popup with timestamp toggle and gated Whisper fallback button when `no_captions` is returned.
* **Verified By:** `test/run-tests.js :: check` (`test/fixtures/youtube.html`) and `test/service-test.js :: check` (Tier 1 subs + gated Tier 2 mock).

### Telegram Channel Single And Batch Clipping
Captures individual messages or a user-selected batch of messages from public Telegram channel pages (`t.me/s/<channel>`), creating one Obsidian note per message.
* **User Intention (Non-Negotiable):** Channel name, canonical message link, timestamp, text, and inline/CSS background photos — never merging multiple messages into one mutable note.
* **Visual / UI Behavior:** Single-message preview plus a collapsible batch checklist when multiple messages are present on the channel page.
* **Verified By:** `test/run-tests.js :: check` against `test/fixtures/telegram.html`.

### Selectable Comments Across Reddit Facebook And YouTube
Lets the owner choose specific comments via the popup checklist (`Top 5`, `None`, individual checkboxes) or the Shadow DOM on-page comment picker before saving.
* **User Intention (Non-Negotiable):** Keep high-signal commentary without dumping noisy threads; picked comments live in `OC.pickedComments` inside the tab and never expand content-script privileges.
* **Visual / UI Behavior:** Live preview updates immediately on checkbox toggle; on-page picker displays a floating pill with picked count and `Esc` exit.
* **Verified By:** `test/a11y-check.js :: check` and `test/run-tests.js :: check`.

### Pentagram And RAG Manager Interop
Emits deterministic `xref_id` metadata (`xref_yt_...`, `xref_x_...`, `xref_reddit_...`, `xref_tg_...`, `xref_fb_...`, or `omni-...` fallback) and optionally notifies `RAG Manager` (`127.0.0.1:27130` `POST /v1/ingest/event`) after vault writes, keeping `ecosystem-secrets.json` tokens strictly inside `local-service`.
* **User Intention (Non-Negotiable):** Clipped notes and transcripts immediately join the Pentagram knowledge graph without exposing local Bearer tokens to browser tabs or failing vault saves when `RAG Manager` is offline.
* **Visual / UI Behavior:** Opt-in toggles in Options (`emitXrefId`, `syncToRagOnSave`), capability status in `hostStatus`, and `· RAG indexed` confirmation in the popup.
* **Verified By:** `test/service-test.js :: check` (mock `:27130` online + offline degradation) and `test/run-tests.js :: check`.

### Selection Clipping
Right-clicking a page with text selected clips only that selection into the same note format, using the same renderer.
* **User Intention (Non-Negotiable):** Capture just the paragraphs that matter without the surrounding page furniture. A selection clip is `kind: selection`, so it is distinguishable downstream.
* **Visual / UI Behavior:** Context-menu entry `Clip selection with Web Clipper Manager`; there is no popup button and no preview step — it saves silently like a quick clip.
* **Verified By:** Manual only — select text, right-click, choose the selection entry. No automated test covers this branch yet.

### Stable Note Identity
Every note carries `id: omni-<hash of the canonical URL>`, so the same page always produces the same ID.
* **User Intention (Non-Negotiable):** Re-clipping the same page must be recognisably the same note downstream. The ID is a stable handle for Dataview, Bases and future dedupe.
* **Visual / UI Behavior:** An `id:` line in the frontmatter, hideable in Options.
* **Verified By:** `test/run-tests.js :: check` asserts `id: omni-…` is present, and absent when disabled.

### Obsidian Vault Writing
Writes the finished note into the Obsidian vault through a small service on this machine, backing up any hand-edited file instead of overwriting it.
* **User Intention (Non-Negotiable):** Silent data loss is unacceptable. If the target note was edited by hand, a timestamped backup is written first. A path that tries to leave the vault is refused.
* **Visual / UI Behavior:** "Save to vault" in the popup and a silent clip from the context menu; a status line reports the exact path written.
* **Verified By:** `test/service-test.js :: check` — save, backup, and traversal-rejection assertions.

### Vault Folder Pickers And Quick Save
Native folder dialogs configure the vault and default clipping folder, with a toggleable Quick Save mode or manual per-clip folder selection.
* **User Intention (Non-Negotiable):** With Quick Save on, clips land instantly in the configured folder. With it off, the owner can choose a specific folder inside the vault for that clip.
* **Visual / UI Behavior:** Quick Save toggle in the popup; `Browse…` buttons in Options for the vault and both folders.
* **Verified By:** `test/a11y-check.js :: check` — its generic control-label assertion covers the Quick Save toggle and both folder fields.

### Attachment Placement Layouts
Images can live in one shared attachments folder, in a subfolder beside each note's folder, or next to the note itself.
* **User Intention (Non-Negotiable):** The owner's vault convention decides where images go, not the tool. Switching the mode must not break existing notes.
* **Visual / UI Behavior:** An attachment-mode choice plus a folder field in Options.
* **Verified By:** `test/run-tests.js :: check` — relative-path assertions for each attachment mode.

### Image Embed Style
Images are embedded either as Obsidian wikilinks (optionally with a width) or as standard Markdown image links.
* **User Intention (Non-Negotiable):** Wikilinks must resolve from anywhere in the vault; standard Markdown must resolve relative to the note for portability outside Obsidian.
* **Visual / UI Behavior:** Embed-style choice and a width value in Options.
* **Verified By:** `test/run-tests.js :: check` — asserts both `![[…|320]]` and `![](../_assets/…)` output.

### Note PDF Export
Renders the captured note as a clean A4 PDF with its images inlined.
* **User Intention (Non-Negotiable):** The PDF must look like the note, not like the web page, and must open on a machine with no access to the vault.
* **Visual / UI Behavior:** A `PDF` button in the popup.
* **Verified By:** `npm run test:pdf` — a real PDF from the installed browser.

### Live Page PDF Export
Prints the live page exactly as it renders, through the browser's own print pipeline.
* **User Intention (Non-Negotiable):** Sometimes the page layout is the thing worth keeping, so this path must not go through the Markdown renderer at all.
* **Visual / UI Behavior:** A `Page PDF` button; the browser briefly shows a debugging banner.
* **Verified By:** `npm run test:pdf` covers the print pipeline the service shares.

### Full Page Screenshot
Saves the entire page — not just the visible viewport — as a PNG or JPEG, capped at a documented height and reported when cut.
* **User Intention (Non-Negotiable):** A screenshot of what the owner actually wants archived. Pages too tall to render are capped and the note says so rather than failing.
* **Visual / UI Behavior:** An `IMG` button; format chosen in Options.
* **Verified By:** `test/syntax-check.js :: walk` confirms the capture path stays parseable and referenced; runtime behaviour needs the manual unpacked-load check.

### Self Contained HTML Archive
Writes one portable `.html` file with every image embedded, so it opens correctly years later with no asset folder.
* **User Intention (Non-Negotiable):** The archive must survive the vault being moved, the service being off, and the original URLs expiring.
* **Visual / UI Behavior:** An `HTML` button; assets are inlined by the service, or left as remote URLs with a visible notice when the service is off.
* **Verified By:** `test/service-test.js :: check` — HTML inlining assertions.

### Markdown Download And Clipboard
The note can leave as a downloaded `.md` file or straight onto the clipboard, with no service and no vault configured.
* **User Intention (Non-Negotiable):** This is the floor of the product. With nothing else installed or configured, the tool still produces usable Markdown.
* **Visual / UI Behavior:** `.md` and `Copy` buttons in the popup.
* **Verified By:** `test/a11y-check.js :: check` — the `.md` and `Copy` controls stay labelled and wired.

### Quick Clip Context Menu And Shortcuts
Right-clicking or pressing `Alt+Shift+S` clips the page silently using saved settings, without opening the popup.
* **User Intention (Non-Negotiable):** The fast path must stay fast: no dialog, no preview, no confirmation — just the note, with success or failure on the toolbar badge.
* **Visual / UI Behavior:** `Clip page with Web Clipper Manager` in the context menu; `Alt+Shift+C` opens the popup, `Alt+Shift+S` quick-clips. Shortcuts are rebindable in the browser's own extension-shortcuts page.
* **Verified By:** `test/syntax-check.js :: walk` — manifest command declarations resolve; runtime shortcut behaviour needs the manual unpacked-load check.

### Editable Preview Popup And Side Panel
The popup shows the finished note as editable Markdown, and the same page can open in a persistent side panel that survives outside clicks.
* **User Intention (Non-Negotiable):** The capture is a draft, not a verdict. Whatever is in the box is what gets saved. The side panel keeps the tool open during long reading sessions.
* **Visual / UI Behavior:** Source badge, destination path, Markdown editor, export buttons and a side-panel button in one pane.
* **Verified By:** `test/a11y-check.js :: check` — both pages parse, keep unique ids, and every id the script looks up still exists.

### Settings And Note Shape Options
One options page controls the vault, folders, filename template, attachment mode, embed style, and which callouts and ID appear in the note.
* **User Intention (Non-Negotiable):** Every choice that changes the emitted note must be visible and reversible in one place.
* **Visual / UI Behavior:** Reachable from the popup's gear; includes a "Test write" that proves the vault path works.
* **Verified By:** `test/a11y-check.js :: check` — every settings control has a name and a matching field.

### Accessible Interface
Both pages are operable by keyboard and screen reader, and that is enforced by a test rather than checked by eye.
* **User Intention (Non-Negotiable):** Every control has a name, every async status is announced, focus is always visible. A regression here is a bug, not a polish item.
* **Visual / UI Behavior:** 2px focus rings, labelled controls, live regions for status and errors, reduced motion respected.
* **Verified By:** `test/a11y-check.js :: check`.

### Local Only Privacy
Nothing leaves this machine: no accounts, no analytics, no cloud service, no remote code.
* **User Intention (Non-Negotiable):** Captures may contain private posts. The only outbound traffic is the page's own image requests plus the two allowlisted metadata hosts.
* **Visual / UI Behavior:** Invisible; the absence of a login screen is the feature.
* **Verified By:** `test/service-test.js :: check` — origin and traversal guards; `npm run test:all` for the rest.

### Graceful Degradation
When something is missing — no service, a failed image, a truncated thread — the note still renders and states precisely what was lost.
* **User Intention (Non-Negotiable):** A partial note that admits it is partial beats a blank note or a silent failure.
* **Visual / UI Behavior:** `> [!warning] Partial capture` and `> [!note]- Capture notes` callouts in the note.
* **Verified By:** `test/run-tests.js :: check` — completeness and callout rendering.

### Duplicate Note Detection
The extension asks the service whether the target note already exists and warns before writing over it.
* **User Intention (Non-Negotiable):** Prevent accidental overwrites while keeping the backup snapshot as the safety net.
* **Visual / UI Behavior:** A warning in the popup naming the existing note before the owner confirms the save.
* **Verified By:** `test/service-test.js :: check` — `exists` op and backup assertions.

## 3. Planned Features & App-Merge Wishlist

### Element Picker And Element Screenshot
Hover to highlight one part of a page, then capture just that part as Markdown or as an image.
* **User Intention:** For pages where the useful content is one block rather than the whole document.

### Shadow DOM And Iframe Capture
Reach content inside shadow roots or iframes, which the extractors currently cannot see.
* **User Intention:** Some modern sites render their article body where the extractor cannot look.

### Paywall And Login Detection
Recognise that a page is a wall rather than an article, and say so instead of saving a stub.
* **User Intention:** A clear "this page is paywalled" beats a note containing three paragraphs and an advert.

### YouTube Multi Account Watch Queue `[SHELVED — Indefinitely Paused]`
Persistent local-DB-backed multi-account YouTube watch queue and queue playback tracking.
* **Status:** Shelved / indefinitely paused by owner on 2026-12-17 in favor of direct one-`Clip` YouTube video + transcript capture.

## 4. Deliberately Removed — Do Not Re-Add

These were considered and cut by the owner. They are not easy wins, and they must not reappear in a roadmap or a `[WISHLIST]` entry.

| Category | Removed | Why |
|---|---|---|
| Sources | Bluesky, Mastodon, Hacker News, LinkedIn, Instagram, Threads, WhatsApp, Slack, Discord | Not used by the owner (Instagram re-confirmed excluded 2026-12-17) |
| Metrics & callouts | Upvotes, likes, reposts, engagement callouts | Ephemeral clutter; filing and reading is done manually downstream |
| Comments | Unfiltered bulk comment dumps (selectable comment picking for Reddit, Facebook, and YouTube is active) | Scraping all comments is fragile and noisy; owner-selected comments + author, text, and media take priority |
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
