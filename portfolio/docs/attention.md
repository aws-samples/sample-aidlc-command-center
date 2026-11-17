# Needs attention

[Command Center](../../README.md) › [Portfolio](../README.md) › Attention evidence

The list shows the recorded reason alongside the intent's status. **See why** opens the selected intent's attention items. An intent with several open items keeps each item separate, such as a failed check and a plan blocked by that check.

The detail panel presents:

- The recorded reason, or a factual explanation of the open audit status when no written reason exists.
- The decision question, requested change, impact, and owner when recorded.
- The affected stage and unit, the original opening timestamp, and elapsed time since that record.
- A recorded next step, or a clearly labeled suggested follow-up.
- The events that established the item, with their recorded fields, audit location, and source link.
- Referenced committed files with inline preview, line numbers, download, and provider links where available.

## Interpretation

Existing lifecycle rules decide whether an item remains open. A failed blocking check needs usable passing evidence or the existing explicit lifecycle resolution. A later revision event retains the earlier rejection's explanation. A plan can reference the check that blocked it without borrowing that check's owner or requested action.

Native `Feedback` on `GATE_REJECTED` and `STAGE_REVISING` supplies the reason for revision. The reader also accepts bounded structured fields for `Reason`, `Blocked reason`, `Decision needed`, `Question`, `Requested change`, `Requested action`, `Next step`, `Next Action`, `Owner`, `Decision owner`, and `Impact`. Not every workflow version emits these fields. Feedback on conversation events, prompts, commands, and arbitrary dialogue are not projected into attention summaries.

Text fields follow the existing 512-character limit and sensitive-string redaction. The complete referenced file remains available within file limits. An absent owner does not make the reviewer the owner. An absent question does not imply a specific decision. Elapsed time is time since the recorded event; the app cannot observe uncommitted resolution or live work.

Stale checkpoints and synchronization failures have their own explanations. A repository sync does not refresh the audit's publication clock.

## Supporting files

Sources come from the item's audit events and their explicit `Output path`, `Detail path`, `File`, `Path`, `Target`, `Plan Target`, or `Artifacts` references. The dashboard does not search arbitrary repository files for a plausible explanation.

The server rechecks repository access, resolves a registered file reference, and reads its regular Git blob at the accepted checkpoint. Relative artifact paths must resolve unambiguously within the recorded intent, workspace, or repository context. Missing files, ambiguous paths, unsupported files, and symlinks produce an explanation in the panel while the audit evidence remains visible.

```text
GET /api/leadership/intents/:id/attention-files/:fileId
    ?checkpoint=<commit>
    &workflow=<optional-workflow-id>
    &start=<optional-line>
    &download=true
```

Omit `download` for a numbered preview of up to 100 lines. `start` selects surrounding content. Audit sources are limited to 32 MiB and supporting text artifacts to 2 MiB. Preview lines are bounded; downloading provides the complete supported text with the same sensitive-string redaction. Provider links open the resolved path at the same commit.

If the accepted checkpoint changes while a panel is open, the server asks the user to reopen it instead of silently mixing snapshots. Reading details does not modify repositories or workflow state.

## Verification

`portfolio/tests/leadership.test.ts` covers causal explanations, independent ownership, missing context, native feedback, and redaction. `portfolio/tests/attention-files.test.ts` uses real temporary Git repositories to verify committed content, native artifact lists, preview/download, access boundaries, changed checkpoints, ambiguous paths, and unavailable files.

`node scripts/verify-attention-browser.mjs`, run from `portfolio/`, checks blocked work, decision questions and options in referenced documents, requested revisions, stale audits, filtering and grouping, intent navigation, keyboard dismissal, and mobile layout. Its receipt is `portfolio/qa/attention-browser.json`. All interactive examples use labeled demo records.
