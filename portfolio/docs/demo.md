# Take a tour of Portfolio

[Command Center](../../README.md) › [Portfolio](../README.md) › Tour · [Architecture](architecture.md) · [Engineering tour](../../engineering/docs/demo.md)

After the [single root install](../../README.md#install-once), run `bun run demo:portfolio` for Portfolio only or `bun run demo` for both views, then follow this tour. The screenshots use both views with the automatic [Engineering / Portfolio switch](../../docs/linked-views.md). The Portfolio pages are the same when run independently. The data is illustrative; dates and commit IDs will differ when you seed it yourself.

## 1. Get the portfolio picture

Open **Home**. The demo has seven intents with readable audits across three reporting repositories. A fourth repository demonstrates a reporting gap.

Home focuses on delivery charts and tokens. **Workspaces → All workspaces** shows the intent cards and flags one more registered intent awaiting its first audit. Workspace details include that pending record; delivery charts and **All intents** show the seven readable audits.

Use the shared **Portfolio filters** to narrow by repository, Initiative, Workspace, or search. For example, choose **Data services** to focus on its import and analytics work. Use **Clear filters** to return to the whole portfolio.

![Portfolio home with shared portfolio filters and delivery charts.](images/overview.png)

## 2. Compare delivery views

The two tabs under **Delivery progress** show the same selected work:

| View | Useful question |
| --- | --- |
| **Portfolio map** | How much work is active, blocked, or complete, and which phases have open work? |
| **Lifecycle board** | Where are intents in the lifecycle, and which need follow-up? |

On the **Lifecycle board**, find **Payment Recovery** awaiting a decision in Inception and **Customer Data Import** blocked in Construction. **Catalog Search** appears in the completed section.

![Lifecycle board with recorded phases, status colors, questions, unit progress, and completed work.](images/lifecycle-board.png)

## 3. Find out why work needs attention

Open **Needs attention** in the top navigation. On **Customer Data Import**, choose **See why**.

The panel explains that incoming records omit `customer_id` and send `created_at` as free text. It shows the impact on the import worker, the recorded owner, and the next step: update the mapping, normalize the timestamp, and rerun the check.

There are two related attention items. Switch between **Blocking check** and **Plan approval** to inspect their own evidence.

![The blocker panel showing its cause, impact, owner, next step, and recorded events.](images/attention-details.png)

Scroll inside the panel to **Supporting files**, find **schema-report.json**, and choose **Preview file**. You can read and scroll through the report without leaving the dashboard, or choose **Download file**. The file comes from the same committed snapshot as the evidence.

![The schema report displayed inline, with line numbers and a Download file link.](images/attention-evidence.png)

Next, open **Payment Recovery → See why**. The approval item shows the retry-policy decision and recorded owner; the question items show the saved wording and options. Answers are recorded through the team's AIDLC workflow.

## 4. Drill into an intent

Open **Workspaces → All intents → Checkout Modernization**. Its header shows the **Workspace**, linked **Initiative**, phase checkpoints, delivery summary, and tokens.

![Checkout Modernization with its Workspace, Initiative, phase checkpoints, and delivery and token summaries.](images/intent-progress.png)

Scroll to **Units and delivery readiness**. The example has **one of three units built**. Code, build/test, and CI appear separately so you can distinguish code completion from validation.

Select a unit-stage cell to read its audit event, or choose **Read unit plan** to inspect the committed plan. Further down, **Reviews and rework → Earlier reviews** shows an earlier failed review followed by a successful recheck.

![Unit readiness matrix with separate design, code, build-and-test, and CI evidence.](images/unit-readiness.png)

The intent's **Tokens recorded → View breakdown** link opens its input, output, cache, phase, stage, model, and agent details where recorded. **Read audit evidence** opens the receipt behind the counts.

## 5. Find related work

Open **Workspaces → All workspaces**. Each workspace contains its intent cards, showing recorded status, phase, units, tokens, audit dates, and linked **Initiatives**. Select **Customer onboarding** on a card to open all its member intents across workspaces. Cards without a grouping say **No initiative linked**. Use **Find a workspace** or the repository filter, then choose **need attention** to focus on follow-ups.

![Explore by workspace, with all seven audited intent cards grouped under their project roots.](images/all-workspaces.png)

Open **Payment Recovery** to read its evidence. **Back to all workspaces** returns to the same search and attention filter. **Open workspace** opens the workspace's tabs; **Details** opens its full inventory, including intents awaiting audits.

Choose **All intents** in the Workspaces sidebar. **Separate columns** is the default: every row makes the Workspace and Initiative membership visible.

![Intent table with separate Workspace and Initiatives columns and See why actions.](images/intents.png)

Choose **Group by workspace** to organize those rows by project root while keeping Initiative membership visible.

![The same intent list grouped by source-qualified Workspace.](images/intents-by-workspace.png)

The demo has three workspaces containing five native spaces. Each project root appears once under **All workspaces** and in the sidebar. Select a workspace, then **Workspace details → Workflow context**, to inspect its original `default`, `payments-team`, or `discovery-lab` records, including empty spaces and an intent awaiting an audit.

Select **Commerce platform → Linked initiatives**. Each card tells you how many members belong to this workspace. **Customer onboarding** has one of its three intents here.

![Linked initiatives for Commerce platform, with workspace membership counts and the global initiative destination in the sidebar.](images/workspace-initiatives.png)

Open **Customer onboarding**. The detail page shows all three intents across all three workspaces, with summary counts, statuses, lifecycle, and audit evidence. **Manage intents** opens the full membership editor. The return link takes you back to Commerce platform, while **All initiatives** shows every group you can access.

![The complete Customer onboarding initiative and its three member intents.](images/initiative-detail.png)

## 6. Create or link an initiative

Open **All initiatives → Create initiative** to name an outcome and select intents across repositories.

To add workspace work to an existing group, select **Commerce platform → Link initiative**. Choose **Customer onboarding**. Checkout Modernization is already linked; select another intent and choose **Link intents** to add it, or **Cancel** to leave the demo unchanged. The initiative keeps its existing intents from the other workspaces.

![Link initiative dialog with an initiative selector and the workspace's intents, including an already-linked member.](images/link-initiative.png)

You can also choose **Link to initiative** on an intent's detail page; that intent is preselected. To remove members or change the group's name, use **Edit initiative** or **Manage intents** on the full initiative page. These actions update the dashboard grouping, without moving native spaces or editing source repositories.

## 7. Explore token usage

Return to **Home** and scroll **below Delivery progress** to **Tokens**.

The demo's **All time** view shows:

| Counter | Illustrative total |
| --- | ---: |
| Input | 10,010,000 |
| Output | 1,295,600 |
| Cache read | 43,400,000 |
| Cache write | 2,321,000 |

Four of seven audited intents report these counters. The other three demonstrate missing usage.

Choose **Last 7 days**, **Last 30 days**, **Last 90 days**, or **Custom dates**. The filter shows increases reported in audit receipts during that UTC date range. It does not promise that all those tokens were consumed on those dates.

The **phase heatmap stays visible below the summary**. Compare Workspaces and phases, then switch between input, output, cache read, and cache write. The same time range applies to the summary and heatmap. Workspace links open their detail pages.

![Recorded token summary and phase heatmap grouped by Workspace.](images/token-heatmap.png)

## 8. Read learnings and explore recorded patterns

Open **Learnings** in the header. The demo includes **9 saved rules, 20 agent notes, and 10 practices** across three workspaces.

Choose **Agent notes → Tradeoffs**. The list shows six notes; selecting one opens its full wording and context in the reading pane. **Hide heatmap** makes more room for reading.

![Tradeoff notes with the selected entry, workspace, intent, unit, and source in a reading pane.](images/portfolio-learnings.png)

Choose **View evidence** to read the same note in its committed memory file. The source line is highlighted; **Download file** provides the complete file from that commit.

![The selected tradeoff and its committed memory file with the source line highlighted.](images/portfolio-learning-evidence.png)

Choose **All entries** and **Show heatmap** if it is collapsed. **Workspace × stage** compares counts by recorded stage and workspace. Select a nonzero cell to read its entries. The complete matrix stays in place, and **Clear selection** restores the category's list.

![All 39 demo entries counted by workspace and recorded stage.](images/portfolio-learning-heatmap.png)

Workspace, initiative, stage, and text filters apply to the whole page. The heatmap groups saved fields and counts entries; it does not use an LLM to identify themes or interpret the notes. Learn more about [sources, shared-memory counting, and limits](learnings.md).

When you are ready for your team's data, follow [Connect your repositories](../../README.md#connect-your-repositories).

## Common startup questions

| Symptom | What to do |
| --- | --- |
| `bun: command not found` | Install [Bun](https://bun.com/docs/installation), open a new terminal, and check `bun --version`. |
| Cloning fails with a permission error | Confirm the repository URL and your Git credentials (SSH key or HTTPS), or clone over HTTPS instead. |
| Package installation uses a corporate registry and returns an authentication error | Use the full README install command, including `--registry=https://registry.npmjs.org`. The project's dependencies are public. |
| A default port is already in use | The launcher chooses an available port automatically. If you explicitly requested a busy port, omit that flag or use `--port 0`. |
| The dashboard is empty | For the demo, run `bun run demo:portfolio` or `bun run demo` from the repository root. `bun start` uses your separate project data instead. |
| A connected repository has no intents | In **Repositories**, inspect sync status and branch. Confirm that AIDLC audits are committed on that branch; the code may be in a different repository from its audit. |
| The engineer sees more recent work or tokens locally | Publish the corresponding audit to the tracked branch, then choose **Sync now**. Local ledger updates may not yet be included in a completion audit. See [token sources](token-usage.md#published-usage-versus-the-engineers-local-view). |

## Refresh these screenshots

For maintainers: the capture script uses Node.js, installed Google Chrome, and the project's Playwright dependency. Run it against a freshly seeded demo to keep the documentation representative:

```sh
# Terminal 1, from the repository root
bun run demo --data .data-readme --port 4382 --no-open
```

```sh
# Terminal 2, from the repository root
node scripts/capture-readme.mjs http://127.0.0.1:4382
```

The demo command starts both views and sets up the shared view switch automatically. For screenshots without it, use `bun run demo:portfolio --data .data-readme --port 4382 --no-open` instead. Press Ctrl+C before changing launch modes.

The script, run from the repository root, writes PNGs to `portfolio/docs/images/`, checks the seven audited intents and 39 learning entries, and verifies the screenshot interactions and file downloads. It includes Home, the board, attention evidence, intent readiness, workspace and initiative navigation, tokens, and Learnings. When both views are running, it also captures the linked Engineering preview used in the main README into `engineering/docs/images/`.

For Engineering's full screenshot tour, use its [capture instructions](../../engineering/docs/demo.md#refresh-these-screenshots). Inspect all images before committing them; they are actual browser captures without UI mock responses.
