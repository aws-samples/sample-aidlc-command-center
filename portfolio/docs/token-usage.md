# Recorded token usage

[Command Center](../../README.md) › [Portfolio](../README.md) › Token usage

Portfolio reads token counts from committed native audit events. It does not estimate tokens from code changes, commit messages, session duration, or completed units.

## What appears

- A **Tokens recorded** card on each intent opens its usage panel.
- The panel shows input, output, cache read, and cache write, with exact totals below compact labels.
- **By phase**, **By stage**, **By model**, and **By agent** show the recorded breakdowns. Input-share bars describe the displayed breakdown, not delivery progress.
- Evidence opens the original counter values, event timestamp, commit, and source location inside the dashboard. **Read audit file** previews the committed file and provides a download.
- Portfolio totals include reporting coverage. An intent without usage is not treated as a zero-token intent.
- CSV exports include the four counters, their basis, and the recorded timestamp. Unknown counters are empty cells.

## Home, time ranges, and the workspace heatmap

Home defaults to four summary cards: input, output, cache read, and cache write. Each includes an exact count and the number of intents that report it.

**Time range** offers All time, Last 7 days, Last 30 days, Last 90 days, and custom dates. Presets include today and use UTC calendar dates. Custom start and end dates are both included. The API represents the upper boundary as midnight after the selected end date.

**All time** shows the latest cumulative totals. A date range shows the increase in recorded counts between its starting and ending checkpoints, using earlier records as the baseline. Repeated stage and workflow totals are never added together. The first usage receipt contributes its full count on the audit record date. This measures newly reported tokens; a checkpoint can include work done before it was recorded. It cannot establish exact expenditure by day or hour.

A range with no usage updates shows unavailable counts. An unchanged, comparable receipt establishes a recorded increase of zero. Missing starting counters, counter decreases, and resets leave the affected metric unavailable. If allocation changes between checkpoints, its known increase stays unattributed rather than turning a reclassification into phase consumption.

The **phase heatmap is always visible below the summary cards**. Rows are grouped by source-qualified **Workspace** identity and total the intents across that project root’s native spaces. Empty workspaces remain visible, and legacy audits join their actual project root. Columns follow workflow phases, and the metric switch offers input/output/cache read/cache write. Workspace names open their detail page, which has a **Tokens by phase** shortcut.

The summary and heatmap share repository, Initiative, Workspace, search, attention, and token time filters. Token dates do not filter delivery status. Time range, dates, and metric are stored in the overview URL and survive switching delivery views and returning from an intent. Older URLs with `tokenView=summary` also show the heatmap. CSV exports carry the same token range and include `tokens_from_inclusive_utc`, `tokens_to_exclusive_utc`, and the `recorded_change` basis.

API parameters are `tokenPeriod=all|7d|30d|90d|custom`, `tokenFrom=YYYY-MM-DD`, and `tokenTo=YYYY-MM-DD`. Date fields are required for `custom`. Intent lifetime counts remain in `usage.counts`; filtered changes are in `usage.window`, and the response describes the resolved range in `tokenWindow`.

`node scripts/verify-token-overview-browser.mjs`, run from `portfolio/`, checks summary defaults, time ranges, workspace grouping, filtered totals, navigation, missing data, and mobile layouts and saves screenshots under `portfolio/qa/`. Earlier `?preview=tokens` bookmarks display the accepted summary and heatmap.

## Native source

The implementation was checked against the workflow source at commit `b1be7d0056b94c1fd9da307ba9ea3e331c69dda4`, in `core/tools/aidlc-usage.ts`, `core/tools/aidlc-state.ts`, and `core/tools/aidlc-metrics.ts`.

That workflow emits these structured fields on `STAGE_COMPLETED` and `WORKFLOW_COMPLETED`:

```markdown
## STAGE_COMPLETED
**Timestamp**: 2026-10-05T14:30:00.000Z
**Event**: STAGE_COMPLETED
**Stage**: code-generation
**Tokens In**: 12345
**Tokens Out**: 4100
**Cache Read**: 2000
**Cache Write**: 79600
**Tokens By Model**: model-name=12.3k/4.1k/2k/79.6k
**Tokens By Agent**: main=12000/4000/2000/79000; developer=345/100/0/600

---
```

The four primary counters are exact nonnegative integers. Breakdown entries use `name=input/output/cache-read/cache-write`, separated by semicolons. Native compact `k` and `M` values are supported and marked as rounded. A legacy three-part breakdown leaves cache write unknown. Invalid or truncated segments are skipped; incomplete breakdowns are identified.

The parser adds only these six usage fields to its scalar allowlist. Cost and pricing are outside this release.

## Published usage versus the engineer's local view

The inspected workflow folds usage into `aidlc/.aidlc-sessions/usage-ledger.json`. That runtime ledger is normally ignored by Git and can update throughout a local session. The completion path copies rollups from it into the audit.

Portfolio sees those counts after the audit is committed to a tracked branch and synced. A running stage can therefore have tokens in the engineer's local view that are not yet in a committed audit. **Recorded stages** is a subtotal of published stage rollups, not a live full-intent total.

In the inspected workflow, the usage producer is specific to Claude Code. Other harnesses, disabled tracking, or a missing ledger can produce valid completion events without token fields. The dashboard shows **Not recorded** in that case. Confirm the teammate's actual workflow version and committed audit before expecting a local ledger total to match.

No raw runtime ledger or transcript needs to be committed for this integration. Reading a sanitized ongoing-usage snapshot is a possible later extension; this release reads completion audit rollups.

## Aggregation rules

1. Use only usage-bearing completion events in the selected workflow's audit records. Single-stage side workflows and unrelated events cannot contribute.
2. A native stage rollup is cumulative for the intent's stage. Keep the latest receipt for each stage, regardless of unit or attempt. Do not add retries or successive unit receipts together.
3. A final workflow rollup already includes the stages. Use it as the headline total instead of adding it to stage counts.
4. Without a final workflow rollup, add the latest stage rollups and label the result **Recorded stages**. Ongoing or unreported stages can be missing.
5. If a later stage rollup follows a workflow total, show the stage subtotal; do not invent a new complete total.
6. Workflow usage not attributed to a recorded stage appears as **Stage not recorded**. Known stages use the dashboard's existing phase mapping; unknown stages do not inherit a phase.
7. Missing counters remain unknown; explicit zero remains zero. Cache counters are shown separately as supplied, without adjusting input or inventing a combined total.
8. Native counters can span sessions, units, and restarted workflow runs for the same intent. The dashboard reports the selected run's receipts as cumulative intent usage; it does not claim per-session, per-unit, or per-run expenditure.
9. Model and agent totals use the same selected rollups as the headline counts. They can be rounded or partial and are never used to replace exact primary counters.

Automated verification covers these boundaries in `tests/usage.test.ts` and `tests/usage-window.test.ts`, committed Git ingestion and authorized file access in `tests/committed-usage.test.ts`, and visible controls/evidence in `scripts/verify-usage-browser.mjs` and `scripts/verify-token-overview-browser.mjs`.
