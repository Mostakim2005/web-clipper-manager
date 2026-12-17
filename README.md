# Web Clipper Manager

Clip a **Facebook post, video, or reel**, a **Twitter/X post**, a **Reddit thread**, a **YouTube video** (metadata + thumbnail + transcript), a **public Telegram channel message** (`t.me/s/<channel>`), a **web article** (including Wikipedia),
or a **text selection** into the same Obsidian-ready Markdown note — with a stable
ID (`omni-...` + Pentagram `xref_id`), images, author, date, selected comments, and links — or export it as **PDF**, **full-page PNG/JPEG**,
or a **self-contained HTML archive**.

Everything runs locally. No accounts, no telemetry, no cloud.

**Scope:** six sources (article, Facebook, Twitter/X, Reddit, YouTube direct clip, Telegram public channels), four output formats, and Edge/Chrome only — with selection clipping
as a capture mode rather than a seventh source, 2-tier subtitle-first transcripts (`yt-dlp` captions first, `RAG Manager` `:27130` Groq Whisper v3 strictly last resort), and optional `RAG Manager` live indexing on vault save.
Organisation, tagging, search and AI are handled downstream, not here. The
authoritative in/out list lives in [`docs/PRODUCT.md`](docs/PRODUCT.md) §4.

---

## What works right now

| | Capability | Detail |
|---|---|---|
| ✅ | Article / Wikipedia | Title, author, date, body, images, figcaptions, code, lists, quotes (strips wiki edit chrome) |
| ✅ | Facebook | Posts (text + photos + unwrapped links) and captionless Reels/Videos (clean permalink, author, poster thumbnail, caption hooks) |
| ✅ | Twitter / X | Text, author, handle, date, original-resolution images, video detection (FxTwitter metadata or DOM fallback) |
| ✅ | Reddit | Title, selftext, author, subreddit, gallery images, DOM fallback on 403/429, selectable comment checklist |
| ✅ | YouTube direct clip | Canonical video link, title, channel, thumbnail, description, Tier 1 native captions (`yt-dlp`), gated Tier 2 Whisper fallback, selectable comments |
| ✅ | Telegram channels | Public `t.me/s/<channel>` single-message capture and multi-message batch save (one note per message) |
| ✅ | Selectable comments | Popup checklist (`Top 5` / `None` / individual) + Shadow DOM on-page comment picker for Reddit, Facebook, and YouTube |
| ✅ | Text selection | Right-click a highlighted passage to clip just that part |
| ✅ | One format | Single normalized `Clip` → one renderer, identical skeleton for all sources |
| ✅ | Stable `id` & `xref_id` | `omni-<hash>` + deterministic Pentagram `xref_id` (`xref_yt_...`, `xref_x_...`, etc.) in frontmatter |
| ✅ | Pentagram interop | Optional `POST /v1/ingest/event` to `RAG Manager` (`127.0.0.1:27130`) on save; secrets stay on disk in `local-service` |
| ✅ | Vault folder picker | Browse dialogs for vault, notes folder, attachments folder |
| ✅ | Quick Save | Toggle saving straight into the configured folder, or pick a folder per clip |
| ✅ | Separate note/asset locations | Notes folder and attachments folder are independent settings |
| ✅ | Three attachment modes | Shared folder · subfolder inside each note's folder · next to the note |
| ✅ | Embed style | `![[image.png]]` wikilinks (with optional width) or standard `![](path)` |
| ✅ | Markdown export | Vault write, `.md` download, clipboard |
| ✅ | Note PDF | A4 render of the note with images inlined |
| ✅ | Page PDF | Prints the live page exactly as it renders (DevTools protocol) |
| ✅ | Full-page screenshot | PNG or JPEG of the whole page, tiled past the viewport |
| ✅ | HTML archive | Single portable `.html` with images inlined as data URIs |
| ✅ | Shortcuts | `Alt+Shift+C` opens the popup, `Alt+Shift+S` quick-clips |
| ✅ | Side panel | Persistent popup replacement that survives outside clicks |
| ✅ | Duplicate check | Warns before overwriting a note that already exists |
| ✅ | Service | Downloads images, writes vault files, refuses path traversal, backs up edited notes |

Verified by five suites: syntax/manifest, accessibility/wiring, extraction/render
(jsdom, real vendored pipeline), service integration, and a real-browser PDF smoke check.

### Not built, on purpose

Instagram, Bluesky, Mastodon, Hacker News, LinkedIn, Threads, WhatsApp, Slack and
Discord are out. So are JSON/CSV/EPUB/DOCX/WARC exports, Notion/Logseq/Joplin
targets, search, tags, highlights, reading status, AI features, Firefox and
Safari. [`docs/PRODUCT.md`](docs/PRODUCT.md) §4 records why, so a future session
does not re-add them.

The multi-account YouTube watch queue is shelved indefinitely in favor of direct YouTube video + transcript clipping.

---

## Install

### 1. Dependencies

```powershell
npm ci
```

### 2. Load the extension

1. Open `edge://extensions` (Chrome: `chrome://extensions`).
2. Turn on **Developer mode** — left sidebar in Edge, top-right in Chrome.
3. Click **Load unpacked**.
4. Select the `extension` folder — the one containing `manifest.json`, **not** the
   repository root. Keep the repository wherever you cloned it.
5. Pin the extension from the toolbar's puzzle-piece menu.

There is no "Custom Extensions" menu in Edge. **Load unpacked** under Developer
mode is the only sideload path.

Expected prompts:

- *Read and change all your data on all websites* — required to extract content
  from any page (`<all_urls>`).
- *Debugger* — required for full-page screenshots and live-page PDF. A brief
  "started debugging" banner appears during those two actions only.

The ID will be `deolmeeiaonpcokalgopkcihblojihlh` (pinned by the manifest `key`).
Do not move the folder afterwards; unpacked extensions break when their path
changes. After editing any file, click the reload arrow on the extension card.

> The pinned `key` is public and safe to commit. Its private half lives in
> `tools/extension-key.json`, which is **not** in this repository — see
> [Security notes](#security-notes).

### 3. Start the local service

Double-click `local-service\start.cmd`, or:

```powershell
npm run service
```

Leave the window open. It listens on `http://127.0.0.1:8787`.

> Without the service the extension still previews, downloads Markdown, HTML, images and page PDFs, but it cannot write into the vault or download article images.

### 4. Configure

Click the extension → ⚙:

1. **Vault path** → `Browse…`
2. **Notes folder** and **Attachments folder** → `Browse…` (both are resolved inside the vault)
3. Pick **attachment mode** and **embed style**
4. **Save settings** → **Test write**

---

## Use

- **Popup** → `Capture this page` → edit the Markdown → `Save to vault`.
- **Right-click** anywhere → `Clip page with Web Clipper Manager` (silent, uses saved settings).
- **Right-click a selection** → `Clip selection with Web Clipper Manager` (only the highlighted text).
- **PDF** renders the note as a clean A4 document.
- **Page PDF** prints the live page through the DevTools protocol.
- **IMG** takes a full-page screenshot in your chosen format.
- **HTML** writes a standalone archive with images inlined.
- **Copy** puts the Markdown on the clipboard.

Default output:

```
<vault>/<notesFolder>/2026-11-02 Title.md
<vault>/<attachmentFolder>/omni-<hash>.jpg
```

with the image referenced as `![[omni-<hash>.jpg]]`, so Obsidian resolves it from anywhere in the vault.

Frontmatter looks like this:

```yaml
---
id: omni-1f3k9x2m0q
source: twitter
kind: post
url: https://x.com/jack/status/20
title: just setting up my twttr
author: jack
author_handle: "@jack"
published: 2006-03-21T20:50:14Z
captured: 2026-11-02T10:00:00Z
images: 1
completeness: 1
tags: [clip/twitter]
---
```

`canonical`, `author_url` and `subreddit` are emitted only when the page supplies
them, so a given note may carry fewer keys than another.

> The `omni-` prefix on note IDs and asset filenames is intentionally unchanged by
> the rename to *Web Clipper Manager*. It is stored inside every note already in a
> vault, and changing it would orphan existing attachments.

---

## Tests

```powershell
npm run test:all    # syntax + accessibility + extraction + service
npm run test:pdf    # real PDF render through installed Edge/Chrome
```

The extraction tests run the **real** vendored Readability + Turndown pipeline inside jsdom against HTML fixtures, so they exercise the same code the browser runs.

CI (`.github/workflows/ci.yml`) runs the four cross-platform suites plus
`npm audit` and a doc/anchor parity stage. The PDF suite is a local Windows check
because it needs an installed browser.

---

## Layout

```
extension/            MV3 extension (load this folder)
  manifest.json
  src/background.js   routing, service calls, CDP capture, PDF/PNG/HTML
  src/content/        extraction adapters (article, facebook, twitter, reddit, selection)
  src/lib/render.js   Clip -> Obsidian Markdown (pure, unit-tested)
  src/lib/settings.js defaults + storage
  src/lib/rpc.js      page -> worker message helper
  src/pages/          popup (also the side panel) + options
  src/vendor/         Readability, Turndown, Turndown GFM, marked
local-service/        loopback HTTP service (vault writes, asset downloads, PDF, folder picker)
test/                 jsdom fixtures + service + PDF tests
tools/                icon generator, key generator, autostart installer
docs/                 product intent, architecture, decisions and traps, module details
preview/              on-demand HTML visual dashboard
```

---

## Documentation

| File | What it answers |
|---|---|
| [`docs/PRODUCT.md`](docs/PRODUCT.md) | What the tool must do and feel like; every feature, the wishlist, and what was deliberately removed |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | How it is built: system map, tech-stack rationale, subsystems, flows, code anchors, recipes |
| [`docs/DECISIONS_AND_TRAPS.md`](docs/DECISIONS_AND_TRAPS.md) | Why it is built this way, what was rejected, and the landmines not to touch |
| [`docs/modules/`](docs/modules) | Deep detail: per-subsystem diagrams and decision rationale |
| [`preview/visual-guide.html`](preview/visual-guide.html) | Visual dashboard version of the documentation — open it in a browser, no server needed |
| [`AGENTS.md`](AGENTS.md) | Build commands, layout and trap pointers for any AI agent working here |
| [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) | Everything this project builds on, and under which licence |

---

## Security notes

- The local service binds `127.0.0.1` only, never `0.0.0.0`, and accepts requests
  only from browser-extension origins (an optional shared token can be required).
- Every requested path is resolved to its real location and rejected if it would
  escape the vault root, including through symlinks.
- Metadata fetches are limited to an `https:` host allowlist (`api.fxtwitter.com`
  and Reddit), so the worker cannot be used as an open proxy.
- No credentials are stored and no remote code is loaded; all libraries are vendored.
- The debugger permission is used for exactly two operations and is always
  detached afterwards.
- `tools/extension-key.json` holds the private key for packaging a `.crx`. It is
  git-ignored and must never be committed or published. The public `key` in
  `manifest.json` is safe.

---

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE). Third-party components keep their own
licences — see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
