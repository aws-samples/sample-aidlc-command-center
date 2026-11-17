# Workspaces and native spaces

[Command Center](../../README.md) › [Portfolio](../README.md) › Workspaces and native spaces · [Terminology](../../docs/terminology.md)

Portfolio uses **Workspace** for a project root, matching Engineering. It groups all intents from the root's native AIDLC spaces. Spaces remain the original child contexts for shared memory, knowledge, and intent registries. Initiatives are optional, dashboard-owned groupings of selected intents around an outcome.

Workspace identity is qualified by repository registration and root directory. Several spaces in one root produce one workspace row. Nested roots and roots in different repositories remain separate. Legacy audits also join their actual project root.

## Creation and discovery

AIDLC creates `default` automatically. Engineers can create another space with `/aidlc space create payments-team` and select it with `/aidlc space switch payments-team`. The dashboard never creates or switches workflow spaces. Once their shared records are committed to a connected repository's tracked branch, its next sync discovers them.

The reader inventories regular Git objects at the immutable tracked commit. It recognizes `aidlc/spaces/<name>/`, including prefixes for nested workspaces, when it contains memory, knowledge, code knowledge, intent registries, or durable intent records. A space with only baseline memory can therefore appear before its first intent. Git does not preserve empty directories: a directory without any committed records cannot be discovered remotely.

`active-space`, `active-intent`, session bindings, and runtime graph files do not determine visibility or create reporting spaces, even if accidentally committed. All discovered spaces are included, independent of any developer's local selection. Legacy audits outside native spaces remain reportable with no invented space.

Spaces have source-qualified IDs: audit repository registration, workspace directory, and space name. Separate `default` spaces stay separate, including nested workspaces in the same repository and copied workspaces in other repositories. This is source identity, not a new authorization boundary or proof of organizational team ownership.

## Intents and identity

The native registry is `aidlc/spaces/<name>/intents/intents.json`, a JSON array:

```json
[
  {
    "uuid": "0199542c-b680-7000-8000-000000000001",
    "slug": "checkout",
    "dirName": "260929-checkout",
    "scope": "service-build",
    "repos": ["checkout-api", "checkout-web"],
    "status": "in-flight"
  }
]
```

The reader accepts native UUIDv7 identities, matches `dirName` exactly, and supports older `<slug>-<uuid-suffix>` records when `dirName` is absent. It does not guess a date-prefixed directory from its slug. Duplicate UUIDs in one workspace, overlapping directory claims, invalid JSON, unsafe paths, oversized registries, and symlink registries produce visible metadata issues. Readable audits can still report independently.

`repository_intent_identities` binds each source workspace and native UUID to a durable dashboard intent ID. When an existing directory first gains registry metadata, its current dashboard ID is adopted. Existing initiative memberships, and audit run identities survive that upgrade. Native bindings survive restarts, removal/restoration, and directory or space moves within the same source workspace. Reusing a directory for a different native UUID creates a different intent. An unregistered legacy intent still uses directory identity; moving it without a usable native binding requires updating its grouping.

The [audit reader's version](../src/committed-audits.ts) is part of the cache key. Updating it reprocesses existing repositories even when their Git head has not changed.

## Progress and repository scope

An intent can declare several code repositories. The dashboard displays that list as **Repositories in scope**, separately from the **Audit repository** publishing its records. The list does not establish which repositories were modified, fetch those repositories, or grant access to them. The optional workspace `repos.json` manifest is not used to infer intent scope.

Registry status (`in-flight`, `complete`, `archived`) is shown separately from delivery status. Audit events remain the progress authority. A registry-only intent appears as **Awaiting committed audit**, contributes no fabricated completion, phase, session, or timeline marker, and can still be included in an initiative. Initiative rollups keep such members visible and cannot claim the group is complete.

## Views and access

- **Workspaces** is a primary navigation tab alongside **Home**. Its sidebar contains **All workspaces**, **All intents**, **All initiatives**, and individual project roots, including roots with only shared records or pending audits.
- **All workspaces → Connect your organization** opens the provider picker for administrators. The directory shows intent cards grouped by workspace, with separate pending-audit notices and links to the full inventory. Home focuses on delivery charts and tokens.
- Each workspace opens its intent table, with **Linked initiatives** and **Sessions** tabs. **Workspace details → Workflow context** retains the full inventory, native spaces, shared memory, registry status, and source paths.
- Workspace is an optional filter across map, board, intents, attention, sessions, token totals, and CSV export. It intersects Initiative, repository, and any existing native-space filters.
- The Intents table defaults to separate Workspace and Initiatives columns. **Group by workspace** presents all matching intents under their project root while retaining initiative links. Both layouts preserve their context through intent drill-down.
- **Link initiative** adds selected workspace intents to an existing group while preserving its other members. Opening a linked initiative shows its full membership and rollups, with a return link to the workspace. **All initiatives** clears workspace scope.
- The Initiative editor can browse Workspaces while retaining selections from other Workspaces; **Manage intents** remains available on the full initiative page.
- Workspace and space metadata, counts, registry-only intents, and source evidence follow existing audit repository permissions. Shared initiatives still require access to every member audit repository.

Native `/spaces` API endpoints and IDs remain unchanged. Workspace endpoints and `workspaceContext` fields are additive; see [shared terminology](../../docs/terminology.md).

## Validation

`tests/spaces.test.ts` uses real temporary Git repositories to verify committed-only discovery, ignored cursors, tracked-branch merges, nested identity, multi-repository intent scope, registry upgrades, rename/restoration persistence, UUID replacement, pending audits, ambiguity, symlinks, legacy layouts, authorization, scoped export.

Workspace checks cover aggregation across native spaces and legacy audits, nested roots, source-qualified identity, filter intersections, sessions, exports, and authorization. Browser checks cover workspace navigation, separate and grouped intent layouts, the token heatmap, and evidence return paths.

Workflow semantics were checked against `awslabs/aidlc-workflows` commit `b1be7d0056b94c1fd9da307ba9ea3e331c69dda4`, especially `docs/guide/03-spaces-and-intents.md` and the registry helpers in `core/tools/aidlc-lib.ts`.
