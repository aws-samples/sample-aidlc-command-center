# Architecture design

[Command Center](../../README.md) › [Portfolio](../README.md) › Architecture · [Tour](demo.md) · [Operations and API](technical-reference.md)

The dashboard turns **committed AIDLC audits into a leadership portfolio**. Engineers continue using their local workflow. This application reads the published records, keeps accepted checkpoints, and lets leaders inspect delivery, attention items, tokens, and evidence across repositories.

This design describes the implemented Portfolio application, with local SQLite storage and bare Git caches. Command Center's root launcher can start Engineering, Portfolio, or both in one Bun process.

## Relationship to Engineering

Engineering retains its React/Vite interface, local Bun server, existing readers, and pages. Each view lives in its own folder (`engineering/`, `portfolio/`); a single root Bun workspace and lockfile install dependencies for both, and the shared launcher lives in the root `scripts/`. The [launcher](../../scripts/launch.ts) offers three choices: Engineering only, Portfolio only, or both.

When both are selected, the launcher starts the two loopback listeners in one process. It configures Portfolio with Engineering's fresh per-run access URL and builds Engineering with Portfolio's actual URL. The shared header links the views without combining their data stores. Each retains its own search, settings, and attention results; theme and return location pass through the navigation link. Standalone launches omit the companion switch.

Both views have React/Vite interfaces, compiled at launch and cached per data directory: Engineering under `.launcher/engineering-ui/`, Portfolio under `.launcher/portfolio-ui/`. Each cache fingerprint includes that view's UI sources, the root dependency lockfile, and the Bun version; Engineering's also includes the companion URL, which is compiled in. Portfolio learns the Engineering address at runtime from its session, so its build does not depend on it. Startup rebuilds when a fingerprint changes. A launcher lock prevents simultaneous launches against the same data directory. A startup failure or Ctrl+C stops every server it started and terminates in-flight build or demo-seeding commands.

Demo mode seeds only the selected views in a separate data directory and preserves edits on restart. Project mode loads existing Engineering settings and saved Portfolio connections. Default port conflicts select an available port; explicit port conflicts fail. The original standalone entry points remain available for harness integration and authenticated Portfolio hosting.

Portfolio also imports Engineering's existing memory parsers when reading committed learnings. This code reuse does not require a running Engineering server. See [Install and launch options](../../docs/linked-views.md) for all three paths.

## Components and boundaries

```mermaid
flowchart TB
    accTitle: AIDLC dashboard components and storage
    accDescr: A single Bun process connects to selected Git repositories, reads committed audits, derives leadership views, and serves authorized browser requests. SQLite, bare Git caches, and encrypted provider credentials stay on the dashboard host.
    engineer["Engineer and AIDLC workflow"]
    git["Selected Git repositories<br/>GitHub, GitLab, Bitbucket, Azure DevOps, other Git"]
    org["Provider organization APIs"]
    browser["Portfolio browser<br/>Home, Learnings, Workspaces, attention"]

    subgraph host["Dashboard host"]
        subgraph bun["One Bun process"]
            http["HTTP server and access checks<br/>Static UI, JSON APIs, CSV, evidence"]
            provider["Provider connectors<br/>Discover and select repositories"]
            sync["Repository service<br/>Scheduled and manual synchronization"]
            reader["Committed-record reader<br/>Audits, registry, plans, artifacts, memory"]
            derive["Validation and derivation<br/>Status, delivery, sessions, usage"]
        end
        cache[("Bare Git caches<br/>Committed objects pinned to SHA")]
        db[("SQLite<br/>Accepted views, history, identity, Initiatives")]
        vault[("Local credential vault<br/>Encrypted provider tokens")]
    end

    engineer -->|"commit and push"| git
    browser <-->|"same-origin requests"| http
    http -->|"connect organizations"| provider
    provider <-->|"list accessible repositories"| org
    provider -->|"register selected repositories"| sync
    vault -.->|"provider access"| provider
    vault -.->|"repository-scoped Git access"| sync
    sync -->|"fetch tracked branch"| cache
    git -->|"Git objects"| cache
    cache -->|"read blobs at one commit"| reader
    reader --> derive
    derive -->|"publish atomically"| db
    db -->|"scoped portfolio and history"| http
    http -->|"save Initiative groupings"| db
    http -->|"read committed evidence files"| reader

    classDef external fill:#f3f5f9,stroke:#9aa8bb,color:#253247;
    classDef service fill:#eaf3fc,stroke:#397fc2,color:#253247;
    classDef storage fill:#eee9fa,stroke:#8270c9,color:#253247;
    class engineer,git,org,browser external;
    class http,provider,sync,reader,derive service;
    class cache,db,vault storage;
```

The boxes inside **One Bun process** are modules, not separately deployed services. The browser runs a React interface, compiled by Vite into static files that the same process serves. React renders every value as a text node, so no markup from audit records or repositories is parsed as HTML. Git runs as a subprocess for fetching and reading objects. There is no separate frontend server, external inference service, or required cloud database.

| Component | Responsibility | Main implementation |
| --- | --- | --- |
| Web interface | Shared portfolio filters, two delivery views, intent drill-down, learnings, files, and tokens. | [App.tsx](../ui/src/App.tsx), [PortfolioViews.tsx](../ui/src/views/PortfolioViews.tsx) |
| HTTP and authorization | Serve the built interface, authenticate requests, enforce project access and CSRF, expose APIs. | [server.ts](../src/server.ts), [repository-api.ts](../src/repository-api.ts) |
| Single sign-on | OpenID Connect sign-in with PKCE, ID token verification, and group-to-role mapping. | [sso-api.ts](../src/sso-api.ts), [oidc.ts](../src/oidc.ts), [sso-config.ts](../src/sso-config.ts), [sessions.ts](../src/sessions.ts) |
| Provider connections | Enumerate accessible repositories, validate selections, save organization connections. | [provider-api.ts](../src/provider-api.ts), [provider-adapters.ts](../src/provider-adapters.ts) |
| Repository service | Configure tracked branches, schedule syncs, retain snapshots, publish repository updates. | [repositories.ts](../src/repositories.ts) |
| Git reader | Resolve the branch, fetch immutable objects, read blobs without checking out or executing source. | [git-reader.ts](../src/git-reader.ts) |
| Committed-record readers | Discover audits, native Spaces and intent identities, unit plans, questions, and reviews. | [committed-audits.ts](../src/committed-audits.ts), [committed-spaces.ts](../src/committed-spaces.ts), [committed-delivery.ts](../src/committed-delivery.ts) |
| Interpretation | Parse allowed fields, validate evidence, derive lifecycle states and leadership summaries. | [audit.ts](../src/audit.ts), [contract.ts](../src/contract.ts), [derive.ts](../src/derive.ts), [leadership.ts](../src/leadership.ts), [usage.ts](../src/usage.ts) |
| Initiative store | User-created groupings, stable membership, scoped visibility, versioned edits. | [initiatives.ts](../src/initiatives.ts) |
| Learnings | Read native committed memory using Engineering's parsers, retain original entries and provenance, aggregate after access checks. | [committed-learnings.ts](../src/committed-learnings.ts), [learnings.ts](../src/learnings.ts) |
| Credential access | Encrypt connection and application secrets, run OAuth/PKCE sign-in, refresh tokens, mint GitHub App installation tokens, and scope Git authentication to verified repository URLs. | [provider-vault.ts](../src/provider-vault.ts), [provider-auth.ts](../src/provider-auth.ts), [provider-git.ts](../src/provider-git.ts) |

## From a commit to a dashboard update

```mermaid
sequenceDiagram
    accTitle: One repository synchronization
    accDescr: After an engineer pushes an audit, the sync service fetches and validates it, publishes an accepted view to SQLite, and the browser reads that view through the dashboard API. A failed fetch retains the prior view.
    participant E as Engineer
    participant G as Tracked Git branch
    participant S as Sync service
    participant R as Audit reader
    participant D as SQLite
    participant A as Dashboard API
    participant B as Browser
    E->>G: Push audit and artifact changes
    S->>G: Fetch on interval or Sync now
    G-->>S: Immutable branch head
    S->>R: Read audit blobs and context at that SHA
    R->>R: Validate records and derive checkpoint
    alt Repository read succeeds
        R-->>S: Accepted view and intent-level diagnostics
        S->>D: Publish current view and retain snapshot
    else Fetch or repository read fails
        S->>D: Save sync error and keep previous accepted view
    end
    B->>A: Request authorized portfolio
    A->>D: Read scoped view
    D-->>A: Accepted checkpoints
    A-->>B: Delivery, attention, tokens, and source references
```

1. **Select the source.** An organization connection lists repositories, but only the ones selected by an administrator are registered. A direct Git connection can specify a branch; otherwise the default branch is resolved at connection time.
2. **Fetch a checkpoint.** The server checks for due work every five seconds. Repositories default to a 60-second sync interval, and **Sync now** triggers a manual refresh. A successful fetch resolves one immutable commit.
3. **Read committed evidence.** The reader discovers audit files and supporting native records at that commit using Git object reads. It reads the full audit files present at the head, including their older events. It ignores uncommitted edits and local active-Space cursors.
4. **Validate and derive.** Structured audit events supply workflow and session state. Unit plans and declared stage scope supply denominators; questions and reviews supply explanations; supported completion events supply tokens.
5. **Publish the repository view.** SQLite receives an atomic update with the accepted view, identity bindings, snapshot history, and synchronization status. An unchanged head at the same reader version updates sync status without publishing a duplicate snapshot.
6. **Refresh the browser.** The browser polls every five seconds when visible and not in an active form or open dialog. Requests return only data the current user can access. Evidence and file actions retain commit provenance.

Three clocks stay distinct: **audit activity time**, **audit publication time on the tracked branch**, and **last dashboard sync**. A code-only commit does not make an old audit fresh.

## Data model

| Record | Identity and relationship |
| --- | --- |
| Repository | A configured source, tracked branch, access project, and optional provider connection. |
| Workspace | A project root qualified by repository registration and root directory. Aggregates intents across its native spaces, matching Engineering. |
| Space | A native context qualified by its source repository and workspace. Identically named Spaces remain distinct. |
| Intent | A stable source identity, using a native registry UUID when present and a directory fallback for legacy records. Native identity bindings preserve membership across new runs and directory changes within a workspace. |
| Workflow and session | Recorded runs and session boundaries under an intent. The current portfolio uses the latest recorded workflow; detail can show prior runs still present in its audit. |
| Accepted checkpoint | A view derived from a particular commit, with evidence references to files and lines. Earlier accepted snapshots are retained. |
| Initiative | Dashboard-owned name, description, version, and selected intent memberships. This is a many-to-many grouping across workspaces and repositories. |

Spaces and intents come from the workflow's committed records. Initiatives are stored independently in the dashboard. Creating or removing an Initiative does not edit source repositories or move intents between native Spaces. The Workspaces navigation area groups the existing views; initiatives can still span project roots. Workspace-filtered initiative lists select groups by membership but retain each group's full rollup. The Link initiative action uses the existing version-checked update API to add intents while preserving the group's other members.

An intent can declare several code repositories while publishing its audit in a separate workspace repository. Declared scope is context; it does not automatically connect those code repositories or grant access to them.

See [Space discovery and identity](spaces.md) and [checkpoint interpretation](repository-progress.md) for the detailed rules.

## Local storage

All paths are relative to the directory supplied with `--data`. The default is `.data/`; the README demo uses `.data-demo/`.

```text
<data>/
├── repository-progress.sqlite   Repository config, views, history, identities, Initiatives
├── git-cache/                   Bare Git caches for selected repositories
├── provider-connections/        Connection metadata and encrypted secrets
├── provider-secrets.key         Local credential encryption key
├── demo-audits/                 Optional local demo repositories
├── engineering-demo/            Engineering's local sample files and demo settings
├── .launcher/                   Launcher lock, demo markers, and cached Engineering UI
└── dashboard.sqlite            Separate legacy audit-import store
```

The demo directories are created only for the selected demos. Engineering-only startup does not create Portfolio's databases. Normal Engineering settings default to `~/.aidlc/dashboard.json`, outside this data directory.

The leadership database uses SQLite WAL mode. Its main tables are `repositories`, `repository_audit_views`, `repository_audit_snapshots`, `repository_intent_identities`, `leadership_initiatives`, and `leadership_initiative_members`.

Back up the dashboard data if you need to preserve accepted history, connection settings, and Initiative groupings. Stop the server before copying database files, or use SQLite's live backup facility. Keep the encrypted provider records and their key together in a protected backup.

The original portable audit export/import system remains separate. Its local capture workers run only with `--legacy-capture`; they are not part of the default repository sync path.

## Access and deployment

**Local use:** the default server listens on `127.0.0.1:4380` and relies on access to the local machine. Git credentials belong to the dashboard host, not the leader's browser.

**Shared use:** run one dashboard instance behind a TLS reverse proxy, with an administrator-controlled authentication file, [single sign-on](single-sign-on.md), or both, and a configured HTTPS public origin. Roles are `admin`, `reviewer`, and `viewer`; project memberships scope repositories, views, evidence, token totals, and exports. Follow the [deployment configuration](audit-reference.md#access-and-deployment).

Only dashboard administrators can manage provider credentials and enumerate organizations. Admins and reviewers can manage Initiatives within their repository access. A shared Initiative is visible only to users who can read every member repository. Version checks prevent concurrent edits from silently overwriting one another.

Organization connections can use provider OAuth sign-in (so enterprise SSO applies), a GitHub App installation, an access token, or the GitHub CLI; see [sign-in methods](provider-connections.md#sign-in-methods). Saved provider tokens, refresh tokens, OAuth client secrets, and GitHub App keys are encrypted with AES-256-GCM. The local key and encrypted records are restricted to the dashboard OS user. Tokens are never returned to the browser, embedded in clone URLs, or saved in browser storage. Generic Git connections can instead use existing SSH or HTTPS credentials on the server. See [provider access and storage](provider-connections.md#credential-storage-and-transport).

Repository ingestion is read-only: no checkout, repository hooks, submodule recursion, source execution, or writes back to the workflow. The dashboard does write its own caches, settings, and Initiative data.

## Failure behavior and interpretation

| Situation | Dashboard behavior |
| --- | --- |
| Fetch or authentication failure | Keep the last accepted view and show the repository sync error. |
| One unreadable intent | Isolate that intent; retain its previous accepted checkpoint when available while other readable intents update. |
| Partial trailing audit record | Exclude the incomplete record from events. |
| Audit deleted from the tracked branch | Remove it from the current portfolio; keep previously accepted snapshots. Initiative membership remains visible as unavailable until removed. |
| Selected repository has no audits | Show a reporting gap. |
| Registered intent has no readable audit | Show it in its Workspace as awaiting an audit; do not invent delivery progress. |
| Missing usage or session end | Show “Not recorded” or “end not recorded.” |

Completion requires an explicit workflow-completion event. “Units built” counts code generation separately from build/test and CI. Token dates represent changes reported in audit receipts; they do not establish exact consumption dates. These rules keep the leadership view tied to what was actually published.

## Current operating scope

The implementation supports up to 50 configured repositories and bounds Git execution and audit input. It has no distributed scheduler or multi-instance coordination. [Limits and API details](technical-reference.md) describe the current constraints.

Provider adapters are implemented and tested with controlled API responses; Git ingestion is tested against actual local repositories. A real organization connection and representative team audit files remain an integration acceptance step.

Learnings is a deterministic collection of current committed memory: saved rules, practices, and the agent's recorded interpretations, deviations, tradeoffs, and open questions. It does not perform semantic clustering or call an LLM. Shared entries are counted once per source, independently of the number of intents. Its source references retain the repository commit and line. See [Learnings](learnings.md) for collection and filtering semantics.

Push webhooks, live usage-ledger ingestion, and managed production hosting are outside this release.
