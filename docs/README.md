# Documentation

[Command Center](../README.md) › Documentation · Views: [Engineering](../engineering/README.md) · [Portfolio](../portfolio/README.md)

Every page has a breadcrumb at the top (`Command Center › View › Page`) to get back here or to its view.
Shared docs live in `docs/`; each view's docs live in `engineering/docs/` and `portfolio/docs/`.

## Shared

| Guide | What it covers |
| --- | --- |
| [Install and launch](linked-views.md) | One-line installer (macOS, Linux, WSL, Windows) or a clone install; Engineering only, Portfolio only, or both. Demo commands, ports, flags, and troubleshooting. |
| [Deployment](deployment.md) | Local setup, remote machines, team-hosted Portfolio behind HTTPS, upgrades, rollback, and backups. |
| [Terminology](terminology.md) | Workspaces, intents, sessions, initiatives, and spaces in both views. |
| [AI-DLC end-to-end check](e2e-testing.md) | Check that the installed AI-DLC still works with both views. |

## Engineering · live local work

[Engineering README](../engineering/README.md): what it shows, guarantees, layout, and development commands.

| Guide | What it covers |
| --- | --- |
| [Tour](../engineering/docs/demo.md) | Local sessions, decisions, issues, artifacts, learnings, timeline, and tokens, with screenshots. |
| [Guide](../engineering/docs/guide.md) | Workflow integration, local folders, settings, and interpreting the views. |
| [Design](../engineering/docs/design.md) | Original design. |

## Portfolio · committed work

[Portfolio README](../portfolio/README.md): what it shows, layout, and development commands.

| Guide | What it covers |
| --- | --- |
| [Tour](../portfolio/docs/demo.md) | Delivery, blockers, workspace cards, initiatives, tokens, and learnings, with screenshots. |
| [Repository connections](../portfolio/docs/provider-connections.md) | Provider setup, access permissions, and connecting organizations or individual repositories. |
| [Workspaces and native spaces](../portfolio/docs/spaces.md) · [Navigation](../portfolio/docs/navigation-preview.md) | Workspace filters, initiative linking, discovery, and identity. |
| [Delivery progress](../portfolio/docs/delivery-progress.md) | Phase scope, units built, testing, CI, reviews, and completion. |
| [Attention evidence](../portfolio/docs/attention.md) | Reasons, owners, next steps, and the files behind blockers and decisions. |
| [Token usage](../portfolio/docs/token-usage.md) | Recorded counters, time ranges, missing values, and local versus published usage. |
| [Learnings](../portfolio/docs/learnings.md) | Saved rules, practices, agent notes, source evidence, and heatmaps. |
| [Export learnings](learnings-export.md) | Download Markdown or JSON across intents from either view. |
| [Architecture](../portfolio/docs/architecture.md) | Components, synchronization, data model, storage, and access. |
| [Single sign-on](../portfolio/docs/single-sign-on.md) | OpenID Connect sign-in for a team-hosted Portfolio: IdP registration, group-to-role mappings, and limits. |
| [Operations and API](../portfolio/docs/technical-reference.md) | Commands, endpoints, limits, and verification. |
| [Source compatibility](../portfolio/docs/compatibility.md) · [Acceptance checks](../portfolio/docs/acceptance.md) | Tested scope and remaining integration work. |

<details>
<summary>Earlier Portfolio design and portable-audit references</summary>

These explain implementation history and retained import/export capabilities. Use [Install and launch](linked-views.md) for current startup commands.

- [Committed-audit design](../portfolio/docs/repository-progress.md)
- [Portable audit reporting](../portfolio/docs/audit-reference.md) · [Contract](../portfolio/docs/contract.md) · [Example scenarios](../portfolio/docs/examples.md)
- [Vendored code notice](../portfolio/vendor/NOTICE.md)

</details>
