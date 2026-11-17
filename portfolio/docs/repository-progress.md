# Portfolio from committed audits

[Command Center](../../README.md) › [Portfolio](../README.md) › Committed-audit design · [Architecture](architecture.md)

## Product boundary

The engineering view can inspect live local AIDLC work in detail. This dashboard gives leadership an overarching view of intents across repositories, using the audit files that have been committed. A Git commit is a publication boundary; structured audit events supply status and progress.

The committed audit is authoritative for delivery state. Organizations can be connected from GitHub, GitLab, Bitbucket Cloud, and Azure DevOps Services; standard HTTPS/SSH Git URLs support other hosts. No customer organization or audit sample has been provided for live validation.

## Reader and projection

```mermaid
flowchart LR
    A[Selected repositories across Git providers] --> B[Fetch tracked branch]
    B --> C[Resolve immutable commit]
    C --> D[Discover committed audit blobs]
    D --> E[Validate native audit records]
    E --> F[Derive workflow and session state]
    F --> G[Portfolio]
    G --> H[Commit / file / line evidence]
```

`git ls-tree` discovers audit files at a single immutable head. `git cat-file` reads their blobs without using a checkout. First-parent, path-limited history identifies when the audit was published on the selected branch, including a merge. An unrelated code commit cannot refresh the audit checkpoint.

Native intent identity uses the committed registry UUID, qualified by source repository and workspace. Persistent bindings adopt existing dashboard IDs when registry metadata is first read, preserving memberships and evidence through native directory changes. Legacy records fall back to directory identity. File-relative shard identity plus normalized record hashes preserves event identity across ordinary appended audit updates. Duplicate syncs do not republish unchanged heads at the same reader version. Each audited intent supplies one current portfolio row; earlier workflow runs remain in the detail view as long as their records remain in the current audit. See [Spaces and native identity](spaces.md).

The reader reuses the existing native parser, strict `aidlc-evidence/v1` contract, and lifecycle derivation. The status projection and inline audit confirmations contain allowlisted structured fields. Raw prompts, responses, and arbitrary narrative are excluded from those projections.

## Interpretation

| Portfolio field | Evidence and boundary |
| --- | --- |
| Intent | A committed AIDLC intent; latest recorded workflow run |
| Workspace | A source-qualified project root containing its native spaces and intents |
| Native space | Committed shared working context, with its own memory, knowledge, and intent registry |
| Awaiting committed audit | An intent registration or durable record with no readable audit checkpoint |
| Initiative | An optional user-created grouping of stable intent IDs, possibly across repositories/providers |
| Initiative completion | Count of explicit intent workflow completions; no shared phase or effort percentage |
| Current phase | Explicit phase records or the documented native stage-to-phase mapping; unknown stages remain unmapped |
| Completed phase | Explicit `PHASE_COMPLETED`; entering a later phase does not complete earlier phases |
| Open decision | An unresolved, scoped `STAGE_AWAITING_APPROVAL` gate |
| Blocked | A recorded blocking sensor failure or unresolved `PLAN_APPROVAL_BLOCKED`; an unverified retry cannot clear a known failure |
| Revising | Recorded gate rejection/revision state |
| Paused | Recorded workflow parking, independent of session endings |
| Completed intent | Explicit `WORKFLOW_COMPLETED` with usable audit boundaries |
| Session checkpoint | Recorded session start/end and attributable stage; never a live presence indicator |
| Stale checkpoint | Open work whose audit publication is at least seven days old |
| Stage/unit counts | Completions and units actually observed; no guessed plan denominator |
| Token usage | Exact counts in `STAGE_COMPLETED` / `WORKFLOW_COMPLETED`; latest cumulative stage snapshots or a final workflow total |
| Agent effort | Not inferred from tokens or session duration |

Activity time, audit publication time, and sync time are presented separately. Source clocks can be inconsistent; invalid clocks, incomplete writes, missing workflow starts, and retained unreadable snapshots produce a verification state. An audit's claim is reported as recorded evidence, not independent proof that deployment or execution happened.

## Initiative groupings

`leadership_initiatives` holds the name, optional description, creator display label, timestamps, and optimistic version. `leadership_initiative_members` holds stable source IDs with repository ID and cached intent metadata. Membership does not reference workflow run IDs or current audit rows, so new runs and removed audits cannot erase the grouping.

An intent may belong to multiple initiatives; normal portfolio totals remain unique by source. The overview, intent list, and CSV accept initiative, workspace, and repository filters together; native-space filters remain supported for older links. Missing members remain in the group detail with an unavailable status and appear in the filtered chart's coverage notice. Registered intents awaiting audits can also be grouped. An initiative cannot be labeled complete when any member is missing, retained, uncertain, or has failed/paused sync.

Admins and reviewers can manage shared initiatives; viewers can read them. Visibility requires read access to every member repository, checked before returning group names, metadata, counts, memberships, reverse links, or exports. This prevents an incomplete authorized subset from misleadingly appearing complete. The editor explains the sharing boundary before saving. Groups require 1–500 intents. Mutations validate all selected IDs before committing and use a version check for edits/removal.

Removing a group deletes only its metadata and membership rows. The operation leaves repositories, intent audit views and other group memberships intact. Native UUID bindings preserve membership across directory changes within one source workspace; moving to another source repository or moving an unregistered legacy directory does not infer identity equivalence.

## Failure handling and scope

- Synchronization publishes each repository atomically. A transport failure retains its previous accepted view with a visible sync warning.
- A malformed or unsupported intent is isolated. Its previous accepted checkpoint is retained if available; other readable intents can update.
- A partial trailing record does not become an event or fabricate workflow completion.
- The current portfolio follows the audit files present at the selected head. Deletions and branch rewrites remove obsolete rows; accepted snapshots remain in the local cache.
- Only the configured branch is tracked. Work on other branches appears after it reaches that branch. The reader does not discover uncommitted sessions.
- Full audit contents at the selected head are read. The bounded Git commit list does not limit event history inside those files.
- Shallow repository history may omit the original audit publication. Repository management identifies shallow sources; full history is preferred for timestamp interpretation.
- Missing audits are reporting gaps, not zero-progress intents. Missing end events are not active-session claims.
- Project membership scopes repository lists, portfolio totals, sessions, CSV, token counts, and evidence details. Provider organization enumeration and credential management are limited to workspace administrators.

## Implementation map

Paths are relative to `portfolio/`.

| File | Responsibility |
| --- | --- |
| `src/git-reader.ts` | Safe Git addresses, branch resolution, fetch, immutable Git reads, and bounded process execution |
| `src/committed-audits.ts` | Native/legacy audit discovery, blob reads, publication identity, validation, and per-intent fallback |
| `src/audit.ts`, `src/contract.ts`, `src/derive.ts` | Existing native evidence parser, strict contract, and lifecycle derivation |
| `src/leadership.ts` | Current intents, phase evidence, unresolved attention items, sessions, freshness, and reporting gaps |
| `src/initiatives.ts` | Persistent user-created groups, stable intent memberships, access-scoped rollups, and versioned mutations |
| `src/repositories.ts` | Configuration, transactional audit publication, snapshot retention, scheduling, and scoped queries |
| `src/provider-adapters.ts` | GitHub, GitLab, Bitbucket, and Azure DevOps organization APIs, pagination, and membership validation |
| `src/provider-vault.ts`, `src/provider-git.ts` | Encrypted local credentials, repository-bound Git authentication, and commit/file/line links |
| `src/provider-api.ts` | Saved organization connections, provider catalog, and explicit repository selection |
| `src/github.ts` | Legacy GitHub CLI endpoints, retained for compatibility |
| `src/repository-api.ts` | Portfolio, intent, session, repository, and CSV endpoints |
| `ui/src/App.tsx`, `ui/src/views/PortfolioViews.tsx` | Portfolio interface, shared filters, portfolio map, and lifecycle board |
| `ui/src/views/InitiativesView.tsx` | Initiative cards, combined status view, intent selection, editing, removal, and visual-view links |
| `ui/src/views/ProviderConnections.tsx` | Provider selection, access forms, saved connections, and repository picker |
| `scripts/seed-leadership-demo.ts`, `scripts/demo-usage.ts` | Idempotent native audit and token fixtures committed to real repositories |

Token projection and aggregation live in `src/usage.ts`; `ui/src/views/UsageView.tsx` renders counters, breakdowns, and inline audit receipts. See [token source formats and limits](token-usage.md).

## Validation boundary

Automated checks cover native audit semantics and actual local Git behavior, plus scoped HTTP APIs and an isolated Chrome walkthrough. The browser suite exercises the committed demo, decision/check evidence, session status, filtering, reporting gaps, all four provider forms, saved connections, selection pagination, partial failures, CSV, and narrow-screen layout. Provider authentication, metadata, and final selection use controlled responses; no real customer organization is contacted. Backend provider tests additionally exercise membership revalidation, credential encryption/rotation, redirects, and Git's URL matching.

Validate against a live organization and your own AI-DLC workflow/harness version before relying on it. Hosted app installation, OAuth sign-in, push webhooks, automatic branch renaming, and usage-ledger ingestion are not part of this local prototype. Provider authentication is associated with each saved organization connection; dashboard user permissions remain project-scoped. See [provider connection details](provider-connections.md).
