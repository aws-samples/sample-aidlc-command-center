# Previous audit-based implementation

[Command Center](../../README.md) › [Portfolio](../README.md) › Portable audit reporting · [Contract](contract.md) · [Examples](examples.md)

This is the October 1 reference for the retained audit/export/collection commands. The current application uses repository commits; see the project README. The earlier README, including its example updates, is preserved below. Its server commands now use `serve:portfolio` to access the original CLI after the single root install.

# AIDLC Dashboard

A working application for collecting AIDLC audit evidence and exploring delivery progress, timing, checks, decisions, and history. Capture, portable files, collection, queries, and the dashboard are one product.

Version 0.1.0 is a local reference implementation with an optional authenticated shared-server mode. It is connected to real audit records, not the earlier interactive mockup. Human pilot acceptance and customer production integration remain release activities.

## Start

Requires Bun 1.3.14 or later. The tested runtime is Bun 1.3.14 on macOS arm64.

```sh
bun install --frozen-lockfile --registry https://registry.npmjs.org
bun run serve:portfolio
```

Open `http://127.0.0.1:4380`. The application starts with an empty workspace on a clean checkout. Use **Connect source** to select a native audit file or intent directory. No cloud account, database service, or frontend build is required.

To explore clearly labeled synthetic evidence:

```sh
bun run demo:audit
bun run serve:portfolio
```

The demo loads nine synthetic workflows across four example projects, covering completed work, parallel units, rework, approval waits, pauses, multiple sessions, and incomplete evidence. See [the example walkthrough](examples.md). These are static audit histories; the command does not launch agents.

The working copy used during development also has the supplied Scientific Calculator API audit registered. That original audit and its reports are local data under `.data/` and are not part of the source repository. The calculator fixture produces 3h 55m 42s overall, 2h 39m 42s code generation, 4m 38s build/test, and a 3m 24s closed gate-wait union.

## Connect a real source

```sh
bun portfolio/src/cli.ts register \
  --input /path/to/intent-or-audit.md \
  --project payments-platform \
  --project-name "Payments Platform" \
  --intent checkout-api \
  --title "Checkout API"

bun portfolio/src/cli.ts export --preview
bun portfolio/src/cli.ts export
bun run serve:portfolio
```

Use the same stable project and intent IDs across machines and transfers. The version field is optional, customer-declared metadata; the tool does not guess the emitting runtime version.

The exporter supports:

- A standalone historical audit Markdown file.
- A directory of audit shards.
- A native intent directory containing `audit/`.
- Discovery under `aidlc/spaces/<space>/intents/<intent>/`, plus flat audit layouts.

```sh
bun portfolio/src/cli.ts discover --input /path/to/repository
```

Source registration enables milestone capture. The `serve` or `watch` process must be running for automatic capture; installing or registering the tool alone does not run a background service.

```sh
# Run only the exporter on a developer machine.
bun portfolio/src/cli.ts watch --data /path/to/reporting-state

# Opt into a ten-minute timer when registering a source.
bun portfolio/src/cli.ts register --input /path/to/audit.md \
  --project project-id --intent intent-id --interval 600
```

Milestones cover workflow, stage, gate, unit, and session-end activity. Complete milestone records are observed every five seconds. Periodic export is off by default. Session end can trigger a capture but cannot create workflow completion. Changes to an attached plan or partial-write condition also trigger a catch-up capture.

Configuration is at `.data/config.json`. It contains source locations, stable identities, outboxes, timer settings, and capture health. To disable a source, set `milestone` to `false` and `intervalSeconds` to `null`. To move a checkout, update its input/output paths while retaining project and intent identity. Configuration changes are read at the next worker tick.

## Transfer and collect

Each capture produces:

```text
<intent-hash>-<capture-time>-<digest>.json
<intent-hash>-<capture-time>-<digest>.json.sha256
```

The JSON includes safe normalized events, provenance, coverage, plan revisions, quality findings, and computed lifecycle intervals in integer milliseconds. The checksum covers the exact JSON bytes. It detects incomplete or changed transfer; it is not a signature of the source's truth or an authenticated human approval.

Move both files with your existing repository or file-transfer process. The dashboard does not commit, push, or transfer files on your behalf.

```sh
bun portfolio/src/cli.ts collect --input /path/to/incoming-reports
bun portfolio/src/cli.ts validate --input /path/to/report.json
```

The local reference path automatically registers each source's outbox as a collection input. A separate collector can watch repository checkouts or mounted transfer destinations. Add directories in **Sources & collection**, or use `collect`, which retains the directory in configuration.

The collector validates the schema, field policy, record attribution, checksums, plan graph, and measurement arithmetic. It independently reconstructs every supplied lifecycle measurement. Repeated packages create no duplicate facts. Late subsets cannot replace stronger evidence. Divergent histories keep the last accepted display, show a conflict, and are excluded from clean timing aggregates. A synchronized export containing all retained evidence resolves a history conflict; contradictory lifecycle records still remain quality findings.

## Explore the dashboard

- **Delivery overview:** permitted projects and workflows, full-result counts, filters, pagination, recorded state, open gates, and freshness.
- **Workflow explorer:** run history and eight connected views: overview, timeline, units/bolts, gates/reviews, sensors, sessions, artifacts, and audit.
- **Timing reports:** eligible and excluded populations, median/p90, per-stage timing, individual durations, date filters, and scoped CSV.
- **Sources & collection:** source setup, manual export, package import, watched directories, capture errors, incomplete transfers, conflicts, and rebuild.
- **Evidence detail:** original symbols, UTC timestamps, safe fields, record identity, source shard, line, and content hash.

URL fragments retain selection and filters. Shared links grant no permissions. Source workflow decisions remain in the AIDLC runtime; the dashboard has no approval or agent-control command.

## Query the same collection

```sh
bun portfolio/src/cli.ts query --project payments-platform
bun portfolio/src/cli.ts query --format csv
```

HTTP endpoints:

```text
GET /api/runs?project=<id>&status=completed&page=1&limit=20
GET /api/runs/<run-id>
GET /api/runs/<run-id>/events?type=SENSOR_FAILED&stage=code-generation
GET /api/reports?project=<id>&from=2026-09-01&to=2026-09-30
GET /api/query?table=runs
GET /api/query?table=stages
GET /api/export.csv
GET /api/runs/<run-id>/export.csv
GET /health
```

Event filters include `q`, `type`, `stage`, `unit`, `source` (shard ID), `from`, `to`, `quality=flagged`, and pagination. Query endpoints expose predefined, permission-scoped operations; there is no arbitrary SQL endpoint.

Reference SQLite tables are `runs`, `events`, `intervals`, `packages`, `selections`, `deliveries`, and `metadata`. The database is `.data/dashboard.sqlite`. Local SQL access is administrator/OS-file access and bypasses HTTP project permissions.

```sql
-- Milliseconds; excludes incomplete/conflicting workflow timings.
SELECT project_id, title, elapsed_ms, gate_wait_ms, publication
FROM runs WHERE eligible = 1 ORDER BY elapsed_ms DESC;

SELECT name, COUNT(*) attempts, AVG(duration_ms) average_ms
FROM intervals
WHERE family = 'stages' AND status = 'completed'
GROUP BY name;

SELECT type, at, stage, unit, shard, line
FROM events WHERE run_id = ? ORDER BY at, line;
```

CSV values use the same accepted collection, include scope/publication/quality context, and neutralize spreadsheet formula prefixes.

## Plans and source compatibility

See [the compatibility matrix](compatibility.md) and [the portable contract](contract.md).

Native units and runtime bolt events are read from audit evidence. Delivery plan membership can be attached using an explicit `aidlc-plan/v1` mapping:

```json
{
  "schema": "aidlc-plan/v1",
  "id": "delivery-plan",
  "recordedAt": "2026-09-29T09:00:00.000Z",
  "units": [
    { "id": "api", "name": "API service", "bolt": "Foundation", "dependencies": [] },
    { "id": "client", "name": "Client", "bolt": "Integration", "dependencies": ["api"] }
  ]
}
```

Register with `--plan /path/to/plan.json` or use the source form. Plan revisions are retained. A mapping supplies declared membership, not evidence that work executed or completed. Per-stage unit completion does not imply that an entire planned unit or bolt is done.

## Access and deployment

Local mode binds to loopback and relies on OS access. Host and origin checks, content security policy, escaped text, and CSRF protection apply. The original audit-import mode reads local packages; the committed-repository dashboard also makes outbound Git and provider API requests.

An optional shared mode uses individual access tokens and project memberships supplied in a local administrator-controlled file:

```json
{
  "users": [
    {
      "id": "reviewer-one",
      "name": "Reviewer",
      "role": "reviewer",
      "projects": ["payments-platform"],
      "tokenSha256": "<sha256-of-a-random-user-token>"
    }
  ]
}
```

Roles are `viewer`, `reviewer`, and `admin`. Reviewers can inspect evidence but do not gain workflow approval authority. `projects: ["*"]` grants workspace scope. Source discovery, global collection, and rebuild require a workspace administrator.

```sh
bun portfolio/src/cli.ts serve \
  --auth-file /secure/path/users.json \
  --public-origin https://dashboard.example.test
```

Place shared deployments behind the customer's TLS reverse proxy. The default listener stays on loopback. To bind another interface, explicitly pass `--host` together with authentication and a public origin. Browser sessions use HttpOnly, SameSite cookies; API clients can use `Authorization: Bearer <token>`. Authorization is re-read on every request, so removal, token rotation, or project revocation takes immediate effect.

The token-file adapter and OpenID Connect [single sign-on](single-sign-on.md) are implemented and tested. Operational ownership and production hosting are not configured by this local delivery.

## Operations and recovery

```sh
bun portfolio/src/cli.ts status
bun portfolio/src/cli.ts rebuild
bun portfolio/src/cli.ts serve --no-watch
```

Keep configuration, accepted packages, and the database together when backing up a reporting instance. Use SQLite's backup facility for a live database, or stop the service before copying its database and WAL files. Source audit files remain owned by the customer.

- **Waiting for checksum:** transfer the matching `.sha256` file.
- **Checksum mismatch:** re-transfer both files from the same capture.
- **Input changing:** the worker retries; complete audit blocks remain eligible.
- **Missing source:** restore or update its configured input path.
- **Conflicting history:** synchronize the source histories and export their union.
- **Incorrect derived state after an update:** rebuild from retained accepted packages.

No automatic destructive cleanup is enabled. Source outages cannot approve, restart, complete, or modify AIDLC execution. Every database publication is transactional, and rebuild rolls back on failure.

## Validation

```sh
bun run check:portfolio
bun run test:portfolio
bun run benchmark

# Requires Google Chrome; validates an already running instance.
cd portfolio && node scripts/inspect-dashboard.mjs
```

The automated suite covers lifecycle accuracy, independent sessions, gate revalidation/rejection, retries, concurrency, sensor pairing, unverified results, safe capture, checksums, duplicates, divergent histories, rebuild, field policy, scoped HTTP access, revocation, source discovery, and periodic/milestone reporting.

`portfolio/qa/` contains recorded verification results. The performance script uses 1,000 synthetic workflows, 100,000 records, and five concurrent readers. Results describe this reference environment only. Pilot usability targets and customer-scale deployment testing are separate release checks; see [acceptance status](acceptance.md).

The native integration reuses the first-field parser from `awslabs/aidlc-workflows` at commit `3e614b6e55963a2d2390c4d8b0877c5a8a33bb2f`, extends the diagnostic export's evidence principles, and preserves the existing metrics sender and workflow source. Attribution and the upstream license are in [vendor/NOTICE.md](../vendor/NOTICE.md).
