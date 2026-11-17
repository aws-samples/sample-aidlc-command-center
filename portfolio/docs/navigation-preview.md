# Portfolio navigation

[Command Center](../../README.md) › [Portfolio](../README.md) › Navigation

When both views are launched, the shared header contains the Engineering / Portfolio switch, search, attention, theme, and settings controls. Portfolio's page navigation sits on its own row: **Home**, **Learnings**, and **Workspaces**. The launcher connects the views automatically. See [install and launch options](../../docs/linked-views.md).

## Browse workspaces and related work

The Workspaces area keeps three global destinations visible in its sidebar:

- **All workspaces** shows **Explore by workspace**: discovered project roots containing intent cards with status, phase, unit progress, tokens, and audit dates.
- **All intents** shows the portfolio-wide intent table, with separate Workspace and Initiatives columns and an optional grouped layout.
- **All initiatives** shows every initiative the viewer can access, across all workspaces.

Individual workspaces appear below those links, with a search field. Selecting one opens its **Intents**, **Linked initiatives**, and **Sessions** tabs. **Workspace details** opens the full inventory and native workflow context. On small screens, **Browse workspaces** expands the sidebar.

**Connect your organization** appears in the All workspaces heading for administrators. It opens the existing provider picker to choose repositories whose committed records supply the workspaces. Settings also retains **Connections** and **Connect organization**. Home shows portfolio filters, delivery charts, and tokens; the workspace card grid lives in All workspaces.

The workspace directory supports workspace/repository search and a **need attention** filter. Opening an intent and returning retains those filters. **Open workspace** leads to its tabs; **Details** and pending-audit notices lead to the full inventory. Workspaces without readable audits remain visible in the unfiltered directory.

The sidebar's workspace counts include registered intents awaiting an audit. The All intents count and delivery tables include intents with readable audits; pending records remain available in Workspace details.

## Link an initiative

From a workspace, choose **Link initiative**, select an existing initiative, and check the intents to add. Already-linked intents are marked. Saving adds the selected members and retains the initiative's existing members in other workspaces. Choosing **Create initiative** opens the full editor, initially focused on that workspace.

An intent's detail page also offers **Link to initiative**, with that intent selected. Admins and reviewers can manage memberships within their existing repository access. Viewers can browse them.

The **Linked initiatives** tab states how many of each initiative's intents are in the selected workspace. Opening a card always shows the **full initiative**: all members, summary counts, recorded statuses, lifecycle, and evidence. A return link leads back to the originating workspace. **All initiatives** remains available in the sidebar and above the detail page.

Use **Edit initiative** or **Manage intents** on that full page to change the name, description, or membership, including removing members. Groupings are stored in the dashboard; source repositories and native workspace membership stay unchanged.

## Scope and compatibility

Workspace tabs carry the selected root between intents, initiatives, and sessions. Global sidebar links clear that scope. Initiative detail uses a separate return-context parameter, so returning to a workspace never filters out the initiative's other members.

Existing intent, initiative, workspace, and native-space URLs still work. **Checkpoint timeline** is deferred; older timeline bookmarks open Portfolio map.

The header's attention count covers the authorized portfolio independently of page filters. Repository sync time uses the oldest successful sync across enabled repositories; intent audit freshness remains separate.

## Validation

From `portfolio/`, run `node scripts/verify-workspace-navigation.mjs http://127.0.0.1:4380` against the seeded demo. It checks global and scoped navigation, full initiative drill-down, additive linking, cancellation, version conflicts, and mobile navigation. It creates and removes its own temporary initiative. Results are written to `portfolio/qa/workspace-navigation-browser.json`.
