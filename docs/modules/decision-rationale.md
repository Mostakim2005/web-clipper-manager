# Decision Rationale & Pivot Maps (module)

> Deep detail for the `[DECISION]` entries in `docs/DECISIONS_AND_TRAPS.md`: what was tried first, why it failed, and the diagram of the pivot. Headers and one-line rules stay in the main doc.

## 1. Pivot: native messaging to a loopback service

`[DECISION: Loopback-HTTP-Instead-Of-Native-Messaging]`

| Option | Outcome |
| :--- | :--- |
| Chrome native messaging | Rejected. `CreateProcess` on Windows does not reliably launch a `.cmd` host, a real `.exe` needs a build toolchain, and the 1 MB message cap truncates screenshots. |
| Loopback HTTP service | Chosen. Any payload size, debuggable with `curl`, and able to open a native folder dialog through PowerShell. |

```mermaid
flowchart LR
    classDef failedNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff
    classDef activeNode fill:#15803d,stroke:#14532d,color:#ffffff

    subgraph Failed["Old Approach (Rejected)"]
        A1[Chrome launches the host via CreateProcess]:::failedNode -->|wrapper not executed| A2[Host never starts]:::failedNode
        A2 -->|1 MB cap| A3[Large captures truncated]:::failedNode
    end

    subgraph Active["Current Approach (Active)"]
        B1[Node service on 127.0.0.1:8787]:::activeNode -->|unbounded JSON body| B2[Any capture size accepted]:::activeNode
        B2 -->|PowerShell -STA| B3[Real folder dialog works]:::activeNode
    end

    subgraph Legend["Legend (Color Guide)"]
        L1[Red = Rejected / Failed Path]:::failedNode
        L2[Green = Active / Working Path]:::activeNode
    end
```

**Walkthrough:** The failed path broke at process launch, before any of the interesting work happened. The active path trades a manual "start the service" step for reliability and debuggability; that trade is the reason the tool still works with the service stopped.

## 2. Pivot: per-adapter Markdown to one renderer

`[DECISION: One-Clip-Object-One-Renderer]`

| Option | Outcome |
| :--- | :--- |
| Each adapter formats its own note | Rejected. Six sources drift into six formats and one format change becomes six rewrites. |
| One `Clip` shape, one `renderNote` | Chosen. A source costs one adapter, and the format is decided in a single file. |

```mermaid
flowchart LR
    classDef failedNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff
    classDef activeNode fill:#15803d,stroke:#14532d,color:#ffffff

    subgraph Failed["Old Approach (Rejected)"]
        A1[Each adapter writes its own note text]:::failedNode -->|formatting drifts| A2[Sources stop looking alike]:::failedNode
        A2 -->|three months later| A3[Frontmatter fix repeated four times]:::failedNode
    end

    subgraph Active["Current Approach (Active)"]
        B1[Adapters fill one Clip object]:::activeNode -->|single render| B2[renderNote is the only formatter]:::activeNode
        B2 -->|one edit| B3[Every source changes together]:::activeNode
    end

    subgraph Legend["Legend (Color Guide)"]
        L1[Red = Rejected / Failed Path]:::failedNode
        L2[Green = Active / Working Path]:::activeNode
    end
```

**Walkthrough:** This is the decision that makes "one note format" a fact rather than a hope. It is also why adding a source is a bounded task: write an adapter, register the hostname, done.

## 3. Pivot: resolve images in the page to defer them

`[DECISION: Image-Tokens-Resolved-Downstream]`

| Option | Outcome |
| :--- | :--- |
| Fetch and store images from the content script | Rejected. Cross-origin fetches are blocked, disk access is forbidden there, and signed CDN URLs expire. |
| Emit tokens plus a URL manifest | Chosen. The privileged layer resolves after settings load, and the service downloads the bytes. |

```mermaid
flowchart LR
    classDef failedNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff
    classDef activeNode fill:#15803d,stroke:#14532d,color:#ffffff

    subgraph Failed["Old Approach (Failed)"]
        A1[Content script fetches image bytes]:::failedNode -->|cross-origin refused| A2[Images silently missing]:::failedNode
        A2 -->|expired signature| A3[Broken links months later]:::failedNode
    end

    subgraph Active["Current Approach (Active)"]
        B1[Emit @@IMG:n@@ plus URL manifest]:::activeNode -->|settings now known| B2[Worker resolves each token]:::activeNode
        B2 -->|URL hash| B3[Stable local filename]:::activeNode
    end

    subgraph Legend["Legend (Color Guide)"]
        L1[Red = Rejected / Failed Path]:::failedNode
        L2[Green = Active / Working Path]:::activeNode
    end
```

**Walkthrough:** Moving the work later is the whole trick. By the time bytes are needed, the code knows the vault path, the attachment mode, and whether the service is running — none of which the page-side script could know.

## 4. Pivot: generic YAML to a hand-rolled scalar

`[DECISION: Hand-Rolled-YAML-Serializer]`

| Option | Outcome |
| :--- | :--- |
| A generic YAML stringifier | Rejected. It adds a dependency to a pure module and produced broken frontmatter on titles containing `:` and quotes. |
| A small dedicated `yamlScalar` | Chosen. Reserved words are quoted, quotes are escaped, safe slugs stay bare. |

```mermaid
flowchart LR
    classDef failedNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff
    classDef activeNode fill:#15803d,stroke:#14532d,color:#ffffff

    subgraph Failed["Old Approach (Failed)"]
        A1[Title contains a colon and quotes]:::failedNode -->|written unquoted| A2[Frontmatter block breaks]:::failedNode
        A2 -->|unparseable YAML| A3[Note invisible to Dataview]:::failedNode
    end

    subgraph Active["Current Approach (Active)"]
        B1[Detect reserved word or special character]:::activeNode -->|quote and escape deliberately| B2[Frontmatter always parses]:::activeNode
        B2 -->|notes stay queryable| B3[Dataview and Bases keep working]:::activeNode
    end

    subgraph Legend["Legend (Color Guide)"]
        L1[Red = Rejected / Failed Path]:::failedNode
        L2[Green = Active / Working Path]:::activeNode
    end
```

**Walkthrough:** The failure is quiet — the note still opens as text, but every query that depends on frontmatter silently skips it. Quoting rules are cheap to own and easy to unit-test, which is why the dependency was refused.

## 5. Pivot: passive injection to on-demand injection

`[DECISION: On-Demand-Content-Script-Injection]`

| Option | Outcome |
| :--- | :--- |
| Declare `<all_urls>` content scripts in the manifest | Rejected. Extraction code runs in every tab and frame at browser start, including pages that will never be clipped. |
| Inject `CONTENT_FILES` when a clip is requested | Chosen. Only the active tab, only on demand, with the same fixed load order. |

```mermaid
flowchart LR
    classDef failedNode fill:#b91c1c,stroke:#7f1d1d,color:#ffffff
    classDef activeNode fill:#15803d,stroke:#14532d,color:#ffffff

    subgraph Passive["Old Approach (Heavy)"]
        A1[Browser opens a tab]:::failedNode -->|manifest match| A2[Scripts injected into every frame]:::failedNode
        A2 -->|never used| A3[Memory and CPU spent for nothing]:::failedNode
    end

    subgraph OnDemand["Current Approach (Light)"]
        B1[User triggers a clip]:::activeNode -->|ensureContent| B2[executeScript injects CONTENT_FILES]:::activeNode
        B2 -->|active tab only| B3[Extraction runs once]:::activeNode
    end

    subgraph Legend["Legend (Color Guide)"]
        L1[Red = Rejected / Heavy Path]:::failedNode
        L2[Green = Active / Light Path]:::activeNode
    end
```

**Walkthrough:** The manifest now declares no content scripts at all. `ensureContent` pings the tab first, so a second clip reuses the already-injected scripts instead of paying for injection again.

## 6. Retained history from the retired visual log

The former `docs/VISUAL_LOG.md` narrated five development phases. Its unique, verifiable content is folded here; the rest was retired.

**Retained (verified in code):**

* **Security hardening.** Origin pinning on the local service, `fs.realpathSync`-based vault containment, SSRF blocking for remote image downloads, PowerShell argument validation for the folder picker, and a restrictive CSP for the exported HTML archive. These are recorded as `[DECISION: Local-Service-Origin-Pinning-And-Symlink-Guards]` and the path/loopback traps.
* **On-demand injection.** Passive content scripts were removed and replaced with `CONTENT_FILES` injection, which is `[DECISION: On-Demand-Content-Script-Injection]`.
* **Per-tab debugger serialisation.** Captures take a per-tab lock before attaching, so two capture operations on one tab cannot interleave. See `[TRAP: Never-Leave-The-Debugger-Attached]`.
* **Dead vendor pruning.** The unused `readability-readerable.js` file was deleted; the vendored set is now Readability, Turndown, Turndown GFM and marked.
* **Quality-of-life surface.** Keyboard commands, side panel, existence check and preview tiling, recorded as `[DECISION: QoL-Surface-Shortcuts-Side-Panel-Duplicate-Check]`.

**Retired as unverifiable (do not cite as fact):**

* The claim that concurrent save/export operations were protected by a general tab mutex. Only the debugger path holds a lock; the save path relies on sequential user actions and the backup step.
* The claim of full WCAG AAA contrast across both themes. Contrast was not instrumented, so the docs now state the enforced accessibility properties (names, labels, live regions, focus rings, unique ids) and claim nothing about a measured contrast ratio.
* A "selection clip" phase described as complete in one place and planned in another. The capability does exist, but it is a branch of `OC.extract` reached only from the context menu, and it is documented that way in `[FEATURE: Selection-Clipping]`.
