# Shared Engineering and Portfolio terminology

[Command Center](../README.md) › [Documentation](README.md) › Terminology · [Engineering](../engineering/README.md) · [Portfolio](../portfolio/README.md)

Portfolio uses **Workspaces** for the same project roots shown in Engineering. Native AIDLC **spaces** remain child contexts inside those roots. They keep their existing names, IDs, registry entries, and memory files.

| Surface | Portfolio terminology | Meaning |
| --- | --- | --- |
| Navigation, filters, intent column, grouped intents, and token heatmap | **Workspace / Workspaces** | A project root. All native spaces inside it contribute their intents once. |
| Landing navigation | **Home** | The landing page for the selected Engineering or Portfolio view. |
| Usage section | **Tokens** | Recorded input, output, cache read, and cache write counts. |
| Session list and intent section | **Sessions** | Working sessions; ending one does not complete an intent. |
| Cross-project grouping | **Initiative** | An optional dashboard grouping of intents across workspaces and repositories. |
| Advanced workflow details | **Native space** | The workflow context below a workspace. Available under **Workflow context**. |

Some similar labels describe different data and deliberately remain distinct:

- **Needs attention** covers Portfolio blockers, decisions, and reporting gaps. Engineering's **Needs you** identifies actions waiting on the engineer. Portfolio does not imply the current viewer owns every item.
- **In progress / Paused / Completed** describe recorded workflow state. Engineering's **Active / Idle / Ended** describe live session activity. An idle or ended session can belong to an unfinished intent.
- **Units built** counts code generation supported by Portfolio's committed evidence. Build/test and CI remain separate. It is not renamed to imply every unit step has passed.
- **Audit event time**, **audit commit time**, and **last sync** remain separate timestamps.
- Provider account terms stay native: a GitHub organization, GitLab group, or Bitbucket workspace is an account container, not an AIDLC project root.

**Checkpoint timeline** is deferred and removed from Portfolio's tabs and shortcuts. Older timeline bookmarks fall back to Portfolio map. The saved comparison at `#view=timeline-options` retains **Delivery timeline**, **Portfolio activity**, and **Intent journeys** for later review; none is promoted into Portfolio. Engineering's Timeline remains intact.

## Workspaces as a navigation area

Portfolio's **Workspaces** area contains global **All workspaces**, **All intents**, and **All initiatives** destinations, plus individual workspace tabs for **Intents**, **Linked initiatives**, and **Sessions**. This navigation grouping does not make initiatives children of one workspace.

An initiative appears in a workspace when it includes at least one of that workspace's intents. **Link initiative** adds selected intents to a group; it does not link every current or future intent automatically. Opening the initiative shows its full membership across all workspaces. The global **All initiatives** destination remains available throughout.

## Data and compatibility

A workspace ID is qualified by repository registration and project-root directory. Identical directory names in different repositories remain separate. A nested project root is its own workspace. Legacy audit layouts join their actual project root without an invented native space.

Workspace filters intersect repository, initiative, and any existing native-space filters. They apply to intents, sessions, token totals, and CSV exports. Access continues to follow repository permissions.

The `/api/leadership/` prefix and native `/spaces` endpoints remain compatible. New clients can use `/api/leadership/workspaces`, `/api/leadership/workspaces/:id`, and `?workspace=<workspace-id>`. Responses add `workspaceContext` and `workspaceId`; intent and initiative IDs do not change.

Engineering's page components, workflows, and original terminology are preserved.
