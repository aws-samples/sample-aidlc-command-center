# Export learnings

Use **Export learnings** on either Learnings page to download one file for an agent, another tool, or your own reference. Choose **Markdown** for a readable document or **JSON** for automated imports.

| View | Default export |
| --- | --- |
| Engineering | All listed intents and native spaces in the selected workspace, including uncommitted memory. Phase and unit filters do not restrict it. |
| Portfolio | All connected workspaces you can access, using their latest collected committed memory. Choose **Current filtered results** to apply the page's filters and heatmap selection across all results pages. |

Exports include rules, practices, interpretations, deviations, tradeoffs, and open questions. Each entry retains its wording, category, workspace, space, intent when recorded, stage, unit, and source file and line. Portfolio also includes the source commit and repository branch.

Shared memory appears once per source, without attributing it to an originating intent. Identical entries from different files remain separate. Exporting does not summarize the text, invoke a model, or upload anything.

## Use the file

1. Open **Learnings → Export learnings**.
2. Choose **Markdown** or **JSON**, then **Download Markdown** or **Download JSON**. Engineering includes all intents in the workspace; Portfolio also lets you choose the scope.
3. Review the entries and any collection issues before attaching the file to your agent.

Portfolio dropdown filters apply immediately. If you edit the search text, **Current filtered results** offers **Apply search and download**. **All connected workspaces** always ignores page filters.

For example, ask an agent: “Read this learnings export. Identify recurring lessons relevant to this project, cite their source files and intents, and distinguish shared rules from intent-specific notes.”

## Completeness and source handling

The export contains current saved memory, rather than a history of every past revision. It preserves continuation paragraphs, nested lists, and indented code belonging to recognized entries. Portfolio exports all matching entries across every results page and restores their full text from the recorded commits. If restoration fails, cached entries remain explicitly marked `shortened`.

Collection issues appear in the file, including unreadable sources, reached limits, and repositories without a current collection. Export success does not guarantee complete coverage. Both formats apply the existing sensitive-value redaction; redacted entries are identified. Review the file before sharing it.

Engineering reads up to 1,000 memory files, 2 MiB per file, 16 MiB total, and 20,000 entries per workspace. It does not follow symbolic links. Portfolio retains its [collection limits and access controls](../portfolio/docs/learnings.md#implementation-and-limits).

## JSON contract

JSON exports use `schemaVersion: 1`, with `view`, `basis`, `generatedAt`, `scope`, `filters`, `entries`, `issues`, and repository collection status. Local source commits and shared-memory intent attribution are `null`. `learnedOn` is set only when recorded; export and sync times are not learning dates.

See the [export types](../shared/learnings-export.ts) for the field definitions. Download routes use the same authentication and repository access checks as the views:

- Engineering: `GET /api/learnings/export?ws=<registered-workspace>&format=json`
- Portfolio: `GET /api/leadership/learnings/export?format=json`

Omit `format` for Markdown. Portfolio accepts the Learnings page's filters and ignores pagination.
