# Portfolio Learnings

[Command Center](../../README.md) › [Portfolio](../README.md) › Learnings · [Architecture](architecture.md)

Open **Learnings** in the Portfolio header to read the same kinds of saved entries as Engineering across all connected workspaces.

| Section | Content | Committed source |
| --- | --- | --- |
| Rules learned | Retained rules, stage, correction ID, and learned date when present. | `aidlc/spaces/<space>/memory/{org,team,project}.md` |
| Agent notes | Interpretations, deviations, tradeoffs, and open questions, with intent, stage, and unit where the path identifies one. | `aidlc/spaces/<space>/intents/<intent>/<stage-path>/memory.md` |
| Practices | The mandated and forbidden practices recorded in team and project memory. | `aidlc/spaces/<space>/memory/{team,project}.md` |

Nested project roots are supported. All native spaces are included; the local active-space and active-intent selections do not restrict Portfolio.

![Portfolio Learnings with a list of saved entries and a reading pane for the selected entry.](images/portfolio-learnings.png)

Filter by **Workspace**, **Initiative**, **Stage**, or the recorded text. Choose **Agent notes** to filter further by **Open questions**, **Tradeoffs**, **Interpretations**, or **Deviations**. Totals describe the workspace, initiative, stage, and search selection; category tabs narrow the entries below them.

Scan the list on the left and select an entry to read its original wording, workspace, intent or shared context, linked initiatives, and source in the reading pane. Your selection is saved in the page URL. Use the arrows to move through the current page of entries.

**View evidence** opens the saved text, its metadata, and the committed file with the relevant line highlighted. **Download file** gives you that file from the same commit. Remote repositories also offer a provider link when available. The page stays in place while you read; use **Refresh dashboard** to load newly collected entries.

![An agent tradeoff with its original memory entry and committed file.](images/portfolio-learning-evidence.png)

## Export learnings

Choose **Export learnings** in the blue export area to download Markdown or JSON. Under **What to export**, choose **All connected workspaces** to include every intent you can access, or **Current filtered results** to apply the workspace, initiative, search, category, and heatmap filters across all results pages.

Dropdown filters apply immediately. Use **Apply** or Enter for search text. The export panel lists the filters included in **Current filtered results**.

The file includes original text, intent or shared context, source paths and lines, commits, and collection issues. Engineering offers the same formats for all intents in one local workspace. See [Export learnings](../../docs/learnings-export.md) for scope, completeness, and the JSON contract.

## Explore the heatmap

**Workspace × stage** shows entry counts across the portfolio. The category tabs also control the heatmap: choose rules, practices, all agent notes, or a particular note type such as tradeoffs.

![Learning counts by workspace and recorded stage.](images/portfolio-learning-heatmap.png)

Click a nonzero cell to show its entries in the list and reading pane. The matrix keeps its full context; **Clear selection** restores the category's full list. Workspace, initiative, stage, and search filters apply to the entire page. Changing a category or filter clears the cell selection.

Counts cover every matching entry, including later pages of the list. Shared memory is counted once per source. Stages follow lifecycle order where known; entries without a recorded stage have their own column. Color shows the number of recorded entries, not severity, delivery risk, or whether a question has been resolved. **Hide heatmap** gives the reading pane more room.

## How it is compiled

The dashboard does **not call an LLM** to compile this page. It uses Engineering's existing `parseLearnings` and `parseStageMemory` functions. Practice extraction follows Engineering's mandated/forbidden section rules. The categories are recorded by the workflow, not inferred from the prose.

```mermaid
flowchart LR
    memory["Workflow saves rules,<br/>practices, and agent notes"] --> commit["Memory files committed<br/>to the tracked branch"]
    commit --> parse["Engineering's parsers<br/>+ committed file references"]
    parse --> scope["Apply repository access<br/>and portfolio filters"]
    scope --> view["Learnings<br/>Original text + evidence"]
```

- Shared memory is read once per source file. Three intents in one native space do not triple its rule count.
- Identical wording in different source files remains separate. The heatmap groups recorded fields and counts entries; there is no semantic clustering or generated summary.
- An initiative filter includes notes belonging to its intents and shared memory applicable to their native spaces. Shared rules are not attributed to a particular originating intent unless that relationship is recorded in the entry itself.
- An `org.md` entry remains an org-scoped source record; its presence does not establish adoption across an organization.
- An open question in stage memory does not establish that an intent is blocked. **Needs attention** uses audit events to determine unresolved workflow decisions and blockers.
- Practice totals count current definitions. `PRACTICES_AFFIRMED` audit events can describe a particular affirmation or appended counts; those events are not added to definition totals.
- Learned dates are shown only when saved with a rule. Sync times and commit times are not presented as the time a learning occurred.

This is a view of the **latest collected committed memory**. Deleted entries leave the current view; it is not a historical ledger of every rule revision. A failed repository sync retains the previous collection and shows its sync state. An unreadable memory file is reported while other readable files remain available.

## Getting entries into the portfolio

1. Connect the repository that contains the workspace's AIDLC memory, using the existing repository connection flow.
2. Commit the memory files produced by the workflow to the tracked branch. An audit-only commit does not contain the agent's stage notes.
3. Wait for the next sync or use **Settings → Connections → Sync**.
4. Open **Learnings**. No model credentials or extra summarization service are needed.

The bundled demo includes **9 rules, 20 agent notes, and 10 practices** across three workspaces. These are illustrative entries committed to real local demo repositories, not team findings.

## Implementation and limits

- Collection: [`committed-learnings.ts`](../src/committed-learnings.ts), called by the committed-audit reader.
- Projection and filtering: [`learnings.ts`](../src/learnings.ts).
- Page and evidence: [`LearningsView.tsx`](../ui/src/views/LearningsView.tsx).
- Repository access is applied before counts, search, source metadata, and file reads. File requests require the source checkpoint; a changed checkpoint returns `409`.
- Memory is limited to 1,000 files, 2 MiB per file, 16 MiB total, and 20,000 entries per repository. Only regular Git blobs are read. Symlinks are not followed.
- List responses contain up to 50 entries. Unusually long entries are marked as shortened after 16,000 characters; their full file remains downloadable. Existing source redaction applies to displayed text and downloads.
- The current repository projection stores the collected entries. A reader-version change causes previously connected repositories to collect memory on their next sync, even if their Git head has not changed.

Engineering also offers workspace-wide downloads from its Learnings lens.
