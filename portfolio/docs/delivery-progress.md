# Delivery progress from committed AI-DLC records

[Command Center](../../README.md) › [Portfolio](../README.md) › Delivery progress

The leadership view summarizes planned work, delivery readiness, open questions, review findings, and changes between collected checkpoints. All inputs come from the selected branch's committed files. Source-code edits and commit messages do not supply completion.

## What leadership sees

- **Portfolio map, lifecycle board, and Intents table:** units built against the committed plan, questions awaiting input with age when recorded, and current reviews needing changes.
- **Intent summary:** units built, stages completed, questions and approvals waiting, and current reviews needing changes.
- **Unit matrix:** design, NFR requirements, NFR design, infrastructure, code generation, build and test, and CI. Select a recorded cell to inspect its audit event.
- **Open questions:** the actual question, context, options, explicit owner, opening time when recorded, and a link into the matching Needs attention item.
- **Reviews and rework:** current verdicts and recorded findings with requested actions; earlier rounds remain expandable.
- **What changed:** newly reported delivery milestones, answered or added questions, and changes to the unit plan since the preceding snapshot collected by this dashboard.
- **Committed files:** read plans, question files, and review records inside the app; download the same committed content or open it on its Git provider.

Spaces, initiative membership, filters, and the three portfolio layouts keep their existing behavior.

## Planned work and readiness

The native unit plan is:

```text
<intent>/inception/units-generation/unit-of-work-dependency.md
```

It must contain one machine-readable YAML block:

```yaml
units:
  - name: checkout-api
    kind: service
    depends_on: []
  - name: checkout-web
    kind: ui
    depends_on: [checkout-api]
```

Names must be unique, dependencies must reference declared units, and the graph must be acyclic. An absent or invalid plan leaves the denominator unavailable. Activity for a unit outside the current plan remains visible and does not enlarge the plan's total.

**Units built** counts explicit `UNIT_COMPLETED` or unit-scoped `STAGE_COMPLETED` events for `code-generation`. Completing design does not count as built. Build/test and CI completion remain separate cells. A completed global stage does not create completion events for its individual units.

`aidlc-state.md` can supply declared stage scope from the `Stage Progress` section: `EXECUTE` includes a stage; `SKIP` excludes it. The reader ignores its completion checkboxes and current-stage pointer. Stage completion comes from explicit audit events. The view does not compare state against audit or create a confidence score.

The unit matrix shows recorded unit activity. A cell without an event does not establish that the team never worked on that step. Overall readiness also shows whether a stage was excluded by declared scope.

Failed blocking checks remain visible until a matching verified pass or an explicit later completion closes that stage. A session ending, an artifact appearing, or a review being READY does not complete code generation, testing, CI, or the intent.

## Questions and waiting time

The reader discovers `*-questions.md` and `*-questions.markdown` files within the intent. It parses numbered question headings, lettered options, and the native `[Answer]:` field. Blank or explicitly pending answers remain unanswered; nonempty saved answers appear in expandable history. Code examples and commented-out questions are ignored.

Unanswered questions become current attention items when their stage/unit is active or their file is referenced in the current workflow. Completion or skipping of that stage closes the associated questions. A question file for a future stage does not create a current blocker by itself.

When available, a matching `DECISION_RECORDED` event supplies the question's opening timestamp. The reader uses its stage, unit, and question identifier or wording. Without that event, the opening time remains unrecorded; it is not substituted with commit time. Ownership comes only from an explicit question-file or audit field.

Question counts and approval-gate counts stay separate. Three open questions plus one approval gate is shown as **3 questions · 1 open approval**. `QUESTION_UNANSWERED` timeout events are not treated as a question counter. If no readable question records exist, the summary leaves the question count unavailable.

Answers and approvals are made through the AI-DLC workflow. The leadership dashboard displays their committed results.

## Reviews and revision history

Reviews use `REVIEW_REQUESTED` and `REVIEW_COMPLETED` audit events. The latest result for the same stage, unit, and reviewer is current. A new request without a result does not hide an earlier NOT-READY result; that result remains current with a pending-recheck note. A later READY result or explicit stage completion clears it from the current issue count. Earlier rounds remain in history.

For newer workflows, detailed findings come from the committed JSON file identified by `Review Record`. Its exact SHA-256 digest must match `Review Record Digest`. Stage, unit, workflow, reviewer, iteration, request ID, artifact fingerprint, verdict, and recorded attempt generation must also match the audit receipt. Changed or unrelated JSON cannot inherit an earlier receipt.

The findings display the recorded description, location, severity, status, and requested action. Resolved, fixed, explicitly accepted-risk, and rejected findings do not contribute to the unresolved count or current follow-up description.

Older `Review File` references remain readable and downloadable even when no structured findings JSON exists. If detailed findings were not committed, the audit verdict remains available without invented explanation. Approval rejection and revision feedback continue to appear in Needs attention.

Review rounds and approval revision cycles are separate counts. The latter counts recorded rejected approval gates.

## Checkpoint changes

The reader compares stable event IDs and parsed delivery documents with the preceding accepted snapshot for the same workflow. New completions, approvals, review results, and verified checks become milestones. Session and agent activity are omitted from this summary.

The first collected checkpoint shows recent recorded milestones rather than claiming a prior comparison. A new workflow starts a new comparison. Changes are retained across code-only commits and unchanged synchronizations.

“Newly reported” means newly visible in the collected checkpoint. A later commit can publish an event that happened earlier. Event timestamps remain visible so publication time and work time are distinguishable.

This feature does not backfill every historical Git commit before the first collection. Earlier workflow runs can still be inspected through the audit history already present in the current committed files. Current plans and question-file contents are not projected onto an earlier workflow.

## Access and limits

The file endpoint is:

```text
GET /api/leadership/intents/:id/files/:fileId?checkpoint=:sha&workflow=:workflowId
GET /api/leadership/intents/:id/files/:fileId?checkpoint=:sha&workflow=:workflowId&download=true
```

Repository authorization applies to metrics, question and review contents, file previews, downloads, history, and exports. File IDs must belong to that intent's collected delivery documents or recorded audit references. Arbitrary paths cannot be requested. A changed checkpoint rejects an old file request so the user can refresh its context.

Readers access regular Git blobs, never the working tree. Symlinks, ambiguous references, traversal paths, unsupported encodings, and oversized inputs are rejected. Inline and downloaded content use the same sensitive-text redaction.

Collection limits include 500 declared units, 150 declared stages, 100 question files, 200 questions per file, 2,000 collected questions per intent, 100 recent structured review receipts, 2 MiB per document, and 16 MiB combined delivery input per intent. Full committed files remain downloadable through authorized references.

## Validation and compatibility

The parser follows the native unit DAG, question-file, stage-scope, and review-receipt formats inspected in workflow reference commit `b1be7d0056b94c1fd9da307ba9ea3e331c69dda4`. Relevant workflow sources include:

```text
core/aidlc-common/stages/inception/units-generation.md
core/knowledge/aidlc-shared/state-template.md
core/tools/aidlc-lib.ts
tests/fixtures/intent-grounding/passing/intent-capture-questions.md
```

Tests exercise real Git commits, artifact-only updates, dirty-file isolation, exact review receipts, legacy review references, question closure, current versus historical reviews, scope totals, and authenticated file access. The browser checks use the illustrative local demo. No representative colleague audit bundle or live customer organization has been connected.

```sh
bun run test:portfolio
bun run check:portfolio
cd portfolio && node scripts/verify-delivery-browser.mjs
```

Recorded token usage is included in this release; see [token sources and aggregation](token-usage.md). Agent effort and additional data-confidence labels remain deferred. Learnings is excluded from this release.
