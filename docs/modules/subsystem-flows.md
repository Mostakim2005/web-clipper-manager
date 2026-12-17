# Subsystem & Flow Diagrams (module)

> Deep detail for the `[SUBSYSTEM]` and `[FLOW]` entries in `docs/ARCHITECTURE.md`. Each diagram is colour-coded with a Legend subgraph so it renders the same in Obsidian and on GitHub. Headers live in the main doc; this file holds the pictures and longer walkthroughs.

## 1. Clip model and token pipeline

`[SUBSYSTEM: Clip-Model-And-Token-Pipeline]` — how a page's images survive the trip from an unprivileged content script to files in the vault.

```mermaid
flowchart LR
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    A([Page DOM]):::startNode -->|clone and absolutise| B[Stash image URLs]:::processNode
    B -->|emit numbered tokens| C[Clip.body with @@IMG:n@@]:::processNode
    C -->|settings known| D{Local service reachable?}:::processNode
    D -->|yes| E[Hash-named local asset]:::outputNode
    D -->|no| F[Keep remote URL]:::trapNode
    E -->|wikilink or relative path| G([Rendered note]):::outputNode
    F -->|remote link plus warning| G

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Trigger / Input]):::startNode
        L2[Teal = Processing]:::processNode
        L3([Green = Final Output]):::outputNode
        L4[Red = Degraded Fallback]:::trapNode
    end
```

**Walkthrough:** The content script cannot fetch cross-origin bytes or touch disk, so it writes placeholders and keeps the real URLs in a manifest. Once settings and host status are known, the worker replaces every placeholder with the best available form. Identical image URLs hash to identical filenames, so re-clipping a page reuses files instead of duplicating them.

## 2. Source adapters

`[SUBSYSTEM: Source-Adapters]` — one entry point, one shape out, however different the sites are.

```mermaid
flowchart TB
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    S([Clip requested]):::startNode --> M{mode is selection?}:::processNode
    M -->|yes| SEL[Clone selected ranges]:::processNode
    M -->|no| D{detectSource URL}:::processNode
    D -->|facebook.com| FB[extractFacebook posts and reels]:::processNode
    D -->|twitter or x| TW[extractTwitter metadata then DOM]:::processNode
    D -->|reddit.com| RD[extractReddit JSON or DOM fallback]:::processNode
    D -->|youtube.com| YT[extractYouTube direct clip]:::processNode
    D -->|t.me/s/| TG[extractTelegram single or batch]:::processNode
    D -->|anything else| AR[extractArticle Readability]:::processNode
    FB --> O[OC.extract finalises title and completeness]:::processNode
    TW --> O
    RD --> O
    YT --> O
    TG --> O
    AR --> O
    SEL --> O
    O -->|validation fails| ERR([Typed error to the UI]):::trapNode
    O -->|shape is identical| C([Clip object]):::outputNode

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Trigger / Input]):::startNode
        L2[Teal = Adapter Logic]:::processNode
        L3([Green = Final Output]):::outputNode
        L4[Red = Failure Path]:::trapNode
    end
```

**Walkthrough:** A single orchestrator picks the branch, and every branch ends in the same object: `kind`, `source`, `url`, `title`, `author`, `body`, `images`, `notes`, `completeness`. Selection mode is a branch of the same orchestrator, not a separate adapter, which is why it renders identically.

## 3. Note renderer

`[SUBSYSTEM: Note-Renderer]` — pure text in, pure text out, no DOM and no browser APIs.

```mermaid
flowchart LR
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    I([Clip plus settings]):::startNode --> F[buildNoteFilename]:::processNode
    I --> AT[attachmentDir and relativeDir]:::processNode
    I --> RT[resolveBodyTokens]:::processNode
    RT --> NI[normalizeImageLinks]:::processNode
    F --> Y[yamlScalar frontmatter]:::processNode
    NI --> Y
    Y --> C{includeSourceCallout?}:::processNode
    C -->|yes| CALL[Source and completeness callouts]:::processNode
    C -->|no| OUT([Note text]):::outputNode
    CALL --> OUT
    Y -.->|unquoted colon or quote| BAD([Corrupted frontmatter]):::trapNode
    BAD -.->|prevented by| Y

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Input]):::startNode
        L2[Teal = Rendering Steps]:::processNode
        L3([Green = Final Output]):::outputNode
        L4[Red = Prevented Failure]:::trapNode
    end
```

**Walkthrough:** Filename, attachment paths, image links and frontmatter are produced independently and then assembled. The red branch is the failure the hand-rolled serialiser exists to prevent: a title containing a colon or quote breaking the YAML block and hiding the note from Dataview and Bases.

## 4. Loopback service and vault writes

`[SUBSYSTEM: Loopback-Service-And-Vault-Writes]` — the only component allowed to touch the disk.

```mermaid
sequenceDiagram
    participant BW as Background worker
    participant SV as Local service
    participant FS as Filesystem
    participant V as Vault

    BW->>SV: POST /rpc with op=save
    SV->>SV: check origin and optional token
    SV->>SV: resolveRealWithMissingTail
    alt path escapes the vault root
        SV-->>BW: refused
    else inside the vault
        SV->>FS: write timestamped backup if note exists
        SV->>FS: download images into the attachment folder
        SV->>FS: write the note
        SV-->>BW: notePath plus warnings
    end
```

**Walkthrough:** Requests arrive only from extension origins. Before any write, the requested path is resolved to its real location and compared with the vault root, which defeats both `..` tricks and symlink escapes. Existing notes are copied aside first, so a re-clip never destroys hand-written annotations.

## 5. Asset URI export contract

`[SUBSYSTEM: Asset-URI-Export-Contract]` — one image reference format shared by two exporters.

```mermaid
flowchart LR
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    M([Note or page Markdown]):::startNode --> R[renderPdfHtml or renderArchiveHtml]:::processNode
    R --> T[asset:// tokens]:::processNode
    T --> S{Service available?}:::processNode
    S -->|yes| I[inlineAssetRefs to data URI]:::processNode
    S -->|no| U[Rewrite to remote URL]:::trapNode
    I --> O([Self-contained PDF or HTML]):::outputNode
    U --> W([HTML with remote images plus notice]):::trapNode
    W -.->|never silently claims| O

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Input]):::startNode
        L2[Teal = Resolution]:::processNode
        L3([Green = Portable Output]):::outputNode
        L4[Red = Degraded Output]:::trapNode
    end
```

**Walkthrough:** Both exporters emit the same token, so only one piece of code knows how to turn a token into bytes. The name is reduced with `path.basename` before lookup, which stops an archive from referencing a file outside the vault.

## 6. Privileged capture via the debugger

`[SUBSYSTEM: Privileged-Capture-Via-Debugger]` — the two things a service worker cannot do natively.

```mermaid
flowchart TB
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    P([IMG or Page PDF pressed]):::startNode --> L[Acquire per-tab debugger lock]:::processNode
    L --> A{attach succeeds?}:::processNode
    A -->|DevTools already open| FB[Viewport screenshot fallback]:::trapNode
    A -->|yes| ACT{operation}:::processNode
    ACT -->|screenshot| SH[Capture tiles up to the stitched cap]:::processNode
    ACT -->|PDF| PR[printToPDF]:::processNode
    SH --> D[Detach in finally]:::processNode
    PR --> D
    D --> O([PNG, JPEG or PDF returned]):::outputNode
    FB --> O

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Trigger]):::startNode
        L2[Teal = Privileged Work]:::processNode
        L3([Green = Output]):::outputNode
        L4[Red = Fallback Path]:::trapNode
    end
```

**Walkthrough:** Attach, act, detach — always in that order, with the lock held so two captures on one tab cannot interleave. The fallback exists because attach legitimately fails when DevTools is open; surfacing a viewport screenshot is better than an error.

## 7. Message routing and command surface

`[SUBSYSTEM: Message-Routing-And-Command-Surface]` — one vocabulary, one gate.

```mermaid
flowchart LR
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    A([Popup]):::startNode --> H[handle dispatcher]:::processNode
    B([Options]):::startNode --> H
    C([Context menu]):::startNode --> H
    D([Keyboard command]):::startNode --> H
    E([Content script]):::startNode --> G{sender allowed?}:::processNode
    G -->|no| X([Unauthorized sender]):::trapNode
    G -->|only FETCH_JSON| H
    H --> R[HOST_STATUS, BUILD, SAVE, PICK_FOLDER, EXPORT_*]:::processNode
    R --> O([Result or typed error]):::outputNode

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Caller]):::startNode
        L2[Teal = Routing]:::processNode
        L3([Green = Response]):::outputNode
        L4[Red = Rejected Caller]:::trapNode
    end
```

**Walkthrough:** Everything the UI can do enters through the same switch, so the privileged surface is one readable list. Content scripts are held to a single allowlisted operation, which keeps a compromised page from driving vault writes.

## 8. Three-tier degradation

`[SUBSYSTEM: Three-Tier-Degradation]` — capability shrinks, the note still appears.

```mermaid
flowchart TB
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    S([Clip requested]):::startNode --> H{Service reachable and vault set?}:::processNode
    H -->|yes| FULL[Vault write, local images, note PDF, inlined archive]:::processNode
    H -->|no| PART[Preview, edit, .md download, copy, page PDF]:::processNode
    PART --> A{Assets resolvable?}:::processNode
    A -->|no| REM[Remote URLs plus completeness note]:::trapNode
    FULL --> O([Note written, gaps reported]):::outputNode
    REM --> O

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Trigger]):::startNode
        L2[Teal = Available Capability]:::processNode
        L3([Green = Output Always Produced]):::outputNode
        L4[Red = Degraded Detail]:::trapNode
    end
```

**Walkthrough:** Missing capability removes features, never the note. Whatever was unavailable is recorded in `completeness` and rendered as a callout, so an incomplete clip is visibly incomplete rather than quietly wrong.

## 9. Flow: article to note

`[FLOW: Article-To-Note]`

```mermaid
sequenceDiagram
    participant U as User
    participant P as Popup
    participant BW as Background worker
    participant CS as Content script
    participant SV as Local service
    participant V as Vault

    U->>P: Capture this page
    P->>BW: BUILD
    BW->>CS: ensureContent then EXTRACT
    CS-->>BW: Clip with @@IMG:n@@ tokens
    BW->>BW: buildNote resolves tokens and renders
    BW-->>P: markdown, notePath, assetDir
    U->>P: Save to vault
    P->>BW: SAVE
    BW->>SV: op=save with assets
    SV->>V: backup, download images, write note
    SV-->>BW: path written
    BW-->>P: confirmed path
```

**Walkthrough:** The popup never parses a page itself. It asks the worker, shows the returned Markdown, and only writes when the owner confirms — except in quick-clip mode, where the same build is written immediately.

## 10. Flow: export to PDF and HTML

`[FLOW: Export-To-PDF-And-HTML]`

```mermaid
flowchart LR
    classDef startNode fill:#1d4ed8,stroke:#1e3a8a,color:#ffffff
    classDef processNode fill:#0f766e,stroke:#115e59,color:#ffffff
    classDef outputNode fill:#15803d,stroke:#14532d,color:#ffffff
    classDef trapNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff

    M([Markdown in the preview]):::startNode --> K{export type}:::processNode
    K -->|note PDF| H1[renderPdfHtml plus puppeteer-core]:::processNode
    K -->|page PDF| H2[printPagePdf over CDP]:::processNode
    K -->|HTML archive| H3[renderArchiveHtml plus inlineAssetRefs]:::processNode
    H1 --> O([A4 PDF]):::outputNode
    H2 --> O2([Live-page PDF]):::outputNode
    H3 --> O3([Portable single file]):::outputNode
    H1 -.->|no service or browser| F([Clear error, no half file]):::trapNode
    H3 -.->|inline failure| R([Remote images plus notice]):::trapNode

    subgraph Legend["Legend (Color Guide)"]
        L1([Blue = Input]):::startNode
        L2[Teal = Export Route]:::processNode
        L3([Green = Artifact]):::outputNode
        L4[Red = Failure Handling]:::trapNode
    end
```

**Walkthrough:** Three routes share the same input. The note PDF and the archive are built from the rendered note; the page PDF deliberately bypasses Markdown entirely because the page layout is the thing being kept.
