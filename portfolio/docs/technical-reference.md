# Operations and API reference

[Command Center](../../README.md) › [Portfolio](../README.md) › Operations and API · [Architecture](architecture.md) · [Deployment](../../docs/deployment.md)

Start with the [README demo](../../README.md#try-the-demo) or the [architecture design](architecture.md). This reference covers the current committed-audit dashboard.

## Command line

The browser's repository setup also has CLI equivalents:

```sh
bun portfolio/src/cli.ts connect --repository /path/to/repository --branch main
bun portfolio/src/cli.ts repositories
bun portfolio/src/cli.ts sync
bun run start:portfolio
```

These commands use `.data/` by default when run from the repository root. Supply the same `--data <directory>` to every command when using another data directory. `connect` also accepts an HTTPS or SSH clone URL and performs an initial sync. Use `bun portfolio/src/cli.ts --help` for all flags.

The [launcher](../../docs/linked-views.md) also offers Engineering only (`bun run start:engineering`) and both views (`bun start`). For the original Portfolio server's full flags, including authenticated hosting and `--legacy-capture`, use `bun run serve:portfolio`.

## Audit discovery and freshness

The reader discovers native Markdown records in:

```text
aidlc/spaces/<space>/intents/<intent>/audit/*.md
aidlc/spaces/<space>/intents/<intent>/audit.md
<workspace>/aidlc/spaces/<space>/intents/<intent>/audit/*.md
aidlc-docs/audit/*.md
aidlc-docs/audit.md
audit/*.md
audit.md
```

The `.markdown` extension and legacy `.aidlc/` layouts are also supported. Records use native `Timestamp` and `Event` fields and a closing `---` separator. Discovery reads regular Git blobs; it does not follow symlinks, execute repository code, or take status from `aidlc-state.md`. That file can supply declared `EXECUTE`/`SKIP` stage scope; its completion checkboxes are ignored.

The dashboard keeps three timestamps separate: the latest recorded audit activity, the commit that published the audit to the tracked branch, and the last successful dashboard sync. Code-only commits do not renew an audit's freshness. An open intent without an audit update for seven days is highlighted for follow-up.

All records in the audit files present at the current tracked commit are read, including older session history. The Git commit-list window does not truncate audit contents. Audits removed from that branch leave the current portfolio. Previously accepted snapshots remain cached. A failed sync retains the last view; an unreadable intent retains its previous checkpoint when available, with a verification warning. Shallow history is disclosed in repository management.

Limits: 50 configured repositories, three concurrent synchronizations, 1,000 audit files per repository, 32 MiB per audit file, 64 MiB combined audit input, and 100,000 events per intent. Sync intervals may be set between 15 and 3,600 seconds through the API/CLI.

## Data, access, and APIs

- `.data/repository-progress.sqlite`: repository configuration, current committed audit views, accepted snapshot history, user-created initiative metadata/memberships. The filename is retained for upgrade compatibility.
- `.data/git-cache/`: bare Git caches. No checkout or source execution is required.
- `.data/demo-audits/`: optional demonstration repositories. Existing earlier demo repositories can be reused.
- `.data/provider-connections/`: saved connection metadata and encrypted credentials.
- `.data/provider-secrets.key`: local encryption key, restricted to the dashboard OS user. Include it with encrypted connection records in a secure backup.
- `.data/dashboard.sqlite`: the original portable audit reporting store, retained separately.

Existing project-scoped authentication and administrator-only repository management apply to the new endpoints. Shared binding requires an access-token file (`--auth-file`), a [single sign-on](single-sign-on.md) file (`--sso-config`), or both, plus a configured HTTPS public origin; see the [deployment guide](../../docs/deployment.md#2-team-hosted-portfolio). The local preview should not be exposed as an unauthenticated shared service.

Admins and reviewers can create, edit, and remove initiatives within their repository access. Viewers can read them. A shared initiative is visible only when the user can read **every** member repository; hidden memberships do not leak through names, counts, CSV, filters, or intent links. Edits and removal require the current version to prevent overwriting another user's changes.

Sign-in endpoints. The two `/api/sso/*` routes exist only with `--sso-config`. `/api/session` also returns the configured `sso` providers (id and label) and whether `tokens` are accepted.

```text
GET    /api/session                 current principal, mode, CSRF token
POST   /api/session                 exchange an access token for a session cookie
DELETE /api/session                 sign out
GET    /api/sso/start?provider=:id  redirect to the identity provider
GET    /api/sso/callback            identity provider redirect target
GET    /api/provider-oauth/callback repository-provider OAuth redirect target
```

```text
GET  /api/leadership
GET  /api/leadership/intents
GET  /api/leadership/intents/:id
GET  /api/leadership/intents/:id/attention-files/:fileId
GET  /api/leadership/intents/:id/files/:fileId
GET  /api/leadership/intent-catalogue
GET  /api/leadership/workspaces
GET  /api/leadership/workspaces/:id
GET  /api/leadership/spaces
GET  /api/leadership/spaces/:id
GET  /api/leadership/initiatives
POST /api/leadership/initiatives
GET  /api/leadership/initiatives/:id
PATCH /api/leadership/initiatives/:id
DELETE /api/leadership/initiatives/:id
GET  /api/leadership/sessions
GET  /api/leadership/learnings
GET  /api/leadership/learnings/:id
GET  /api/leadership/learnings/:id/file
GET  /api/leadership/export.csv
GET  /api/repositories
POST /api/repositories
POST /api/repositories/sync
POST /api/repositories/:id/sync
PATCH /api/repositories/:id
GET  /api/providers
GET  /api/provider-connections
POST /api/provider-connections
GET  /api/provider-connections/:id/repositories
POST /api/provider-connections/:id/connect
GET  /api/provider-apps
POST /api/provider-apps
DELETE /api/provider-apps/:id
POST /api/provider-oauth/start
```

`/api/progress` and `/api/progress/export.csv` are aliases for the committed-audit portfolio. The legacy `/api/github/*` CLI endpoints remain available for compatibility. The earlier commit-inference prototype has been removed from the active reader and UI. Existing cached prototype data is not deleted.

Learnings accepts `workspace`, `initiative`, `space`, `stage`, `q`, `kind` (`rule`, `note`, `practice`), `category`, and `page`. The result includes up to 50 entries, scoped totals, a workspace/stage count matrix, and collection issues. `cellWorkspace` and `cellStage` narrow the reader while retaining the matrix's scope; `cellStage` uses `stage:<recorded-stage>` or `unrecorded`. The matrix counts all matching entries before pagination. Its file endpoint requires `checkpoint=<commit>` and optionally accepts `start=<line>` or `download=true`. Only collected, authorized source references can be read. See [Learnings](learnings.md) for native file formats and limits.

Initiative requests accept `{name, description?, intentIds}`; edit requests also supply `version`, and removal accepts `{version}`. `intentIds` are stable source IDs, not workflow run IDs. The intent detail endpoint accepts a stable intent ID and an optional `?workflow=<run-id>` for prior runs. Portfolio/list/export endpoints accept `?initiative=<initiative-id>`, `?workspace=<workspace-id>`, and the legacy native-space filter `?space=<space-id>`; these filters intersect repository scope. Sessions also accept a workspace filter. Workspace detail aggregates child spaces without changing their IDs. Groups support 1–500 intents, including committed registrations awaiting audits. The paginated intent catalogue includes those registrations for selection.

For older clients, the overview's `initiatives`/`matchingInitiatives` fields and 64-character `/api/leadership/initiatives/<workflow-id>` route remain aliases for **intents**. New clients should use `intents`, `matchingIntents`, and `/intents/:id`. New initiative IDs are prefixed `initiative-`; the `/initiatives` collection exclusively returns user-created groups.

## Verification and original evidence reporting

```sh
# From the repository root
bun run check:portfolio
bun run test:portfolio
node scripts/capture-readme.mjs http://127.0.0.1:4380

# Browser checks, from portfolio/
cd portfolio
node scripts/verify-attention-browser.mjs http://127.0.0.1:4380
node scripts/verify-delivery-browser.mjs http://127.0.0.1:4380
node scripts/verify-usage-browser.mjs http://127.0.0.1:4380
node scripts/verify-token-overview-browser.mjs http://127.0.0.1:4380
node scripts/verify-workspace-navigation.mjs http://127.0.0.1:4380
node scripts/verify-learnings-browser.mjs http://127.0.0.1:4380
```

Run browser checks against the seeded demo. The Learnings check also exercises the optional Engineering link; use [linked local apps](../../docs/linked-views.md) for that check. Reports and screenshots are written under `portfolio/qa/`. The README capture checks the current navigation and screenshots without changing data. Workspace navigation checks create and remove a temporary initiative, covering additive linking, scoped navigation, version conflicts, and mobile layouts. Token checks cover time ranges, phase heatmaps, missing and zero counts, source evidence, and both delivery views. Learnings checks cover category and cell filtering, original text, file downloads, reader state, dark theme, and mobile layouts.

Backend tests cover stable membership across workflow runs and restarts, overlapping groups, missing audits, explicit completion, access boundaries, CSRF, and conflicting edits. Reader tests use real temporary Git repositories to check committed-only reads, branch merges, partial audits, rewritten history, memory collection, session semantics, and access scope. Provider tests use controlled responses for adapters, organization boundaries, pagination, credential rotation, HTTP access control, redirects, and Git URL matching. They do not connect a customer organization.

Implementation notes: [committed audit architecture](repository-progress.md). The original audit export/import commands, tests, and examples remain available in [the audit reference](audit-reference.md) and [example scenarios](examples.md). `bun run demo:audit` seeds those original portable-report examples. Their local capture workers run only when the server is started with `--legacy-capture`.
