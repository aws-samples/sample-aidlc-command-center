# Repository provider connections

[Command Center](../../README.md) › [Portfolio](../README.md) › Repository connections · [Deployment](../../docs/deployment.md#25-connect-repositories)

**Workspaces → All workspaces → Connect your organization** opens the provider picker. It is also available under **Settings → Connect organization**. Organizations from different providers can coexist. Select repositories from each connection; their committed AIDLC audits feed the same portfolio map, lifecycle board, intent details, and session list. User-created initiatives can group intents across these repositories and providers.

After selection, syncing discovers every committed AIDLC Space and intent registry in those repositories, including nested workspaces. It does not inspect local active-space cursors. A code repository may participate in an intent whose audit lives in a separate workspace repository: connect the repository publishing those records. A registry's declared code repositories do not automatically trigger new connections or grant access. See [Spaces](spaces.md).

The local demo requires no organization access. The connector implementation is tested with controlled provider responses; a real customer organization has not yet been connected or validated.

## Sign-in methods

Every provider offers the same choice under **Sign-in method**. The saved connection keeps its ID when an administrator switches methods or signs in again.

| Method | Providers | What the dashboard stores | Token lifetime |
| --- | --- | --- | --- |
| **OAuth sign-in (SSO)** | GitHub and GitHub Enterprise Server, GitLab.com and self-managed, Bitbucket Cloud, Azure DevOps through Microsoft Entra ID | The granted access and refresh tokens, encrypted | Refreshed automatically before expiry (GitLab and Bitbucket about 2 hours, Entra ID about 1 hour). GitHub OAuth App tokens do not expire. |
| **GitHub App installation** | GitHub and GitHub Enterprise Server | The App's private key and the organization's installation ID | Installation tokens are minted on demand and cached for under an hour: metadata-only for repository discovery, and contents-read narrowed to one repository for each Git fetch |
| **Access token** | All four | The pasted token (and Atlassian email), encrypted | Until the token expires or is revoked |
| **GitHub CLI** | GitHub | Nothing; uses the server's `gh` session | Managed by `gh` |

OAuth sign-in sends the administrator to the provider's own login page, so the organization's enterprise SSO applies unchanged: GitHub SAML SSO authorization, GitLab group SAML, Atlassian Guard, and Entra ID conditional access. The dashboard never handles the administrator's provider password. A GitHub App needs no personal identity and is the least-privilege choice for GitHub: it is limited to the repositories chosen at installation, with **Contents: Read** and **Metadata: Read**. GitHub OAuth Apps cannot request read-only access to private repositories and use the `repo` scope.

When a provider rejects a refresh (a revoked grant, or an expired refresh token), the connection is marked **Sign-in required**. Repository syncs keep the last accepted audit view and report the error until an administrator chooses **Sign in again**. A temporary provider outage does not change the connection's state.

GitHub's API reports when an organization requires SAML SSO authorization for a token; the dashboard shows that requirement instead of a generic access error.

### One-time application setup

Each provider host needs one registration, made from the connection form the first time it is used. The form shows the exact callback URL to register: `<dashboard origin>/api/provider-oauth/callback`. For a shared deployment that origin is `--public-origin`. Locally, use a fixed `--port` so the callback URL stays the same; GitHub and Entra ID accept any loopback port, while GitLab and Bitbucket compare the URL exactly.

| Provider | Register | Permissions to grant |
| --- | --- | --- |
| GitHub / GHES OAuth App | Organization **Settings → Developer settings → OAuth Apps** | Requested at sign-in: `repo` |
| GitHub App | Organization **Settings → Developer settings → GitHub Apps**; generate a private key; install the App on the organization | Repository **Contents: Read**, **Metadata: Read**; no webhook required |
| GitLab | Group or instance **Applications** (confidential) | `read_api`, `read_repository` |
| Bitbucket Cloud | Workspace **Settings → OAuth consumers** (private consumer with the callback URL) | **Account: Read**, **Repositories: Read** |
| Azure DevOps | Microsoft Entra **App registrations** (web platform, client secret) | Delegated **Azure DevOps → vso.code**; optionally restrict to your tenant |

Client secrets and private keys are encrypted in `.data/provider-apps/` with the same key as connection credentials and are never returned to the browser. An application in use by connections cannot be removed until those connections use another method.

### OAuth flow and protections

1. An administrator chooses **Sign in with …**. The server creates a single-use, 256-bit `state` bound to the provider, host, namespace, and redirect URI, valid for ten minutes. Entra ID also receives a PKCE S256 challenge.
2. The provider redirects back to the callback. Dashboard session cookies are `SameSite=Strict`, so the callback is authorized by the single-use state the administrator created, not by a session. Replayed, forged, or expired states are rejected.
3. The server exchanges the code with the client secret, refuses grants that lack the required scopes, validates access by listing the namespace's repositories, and only then saves the connection. It then redirects to the repository picker. Failures return to the connection page with a message; no partial connection is saved.

Concurrent repository syncs share one refresh per connection, because GitLab refresh tokens are single-use. Rotated tokens are re-encrypted in place. If the provider rejects a token before its recorded expiry, the API call or Git fetch obtains one replacement and retries once; a rejected refresh first checks whether another writer already rotated the pair.

The token exchange, refresh, scope check, and GitHub App behavior follow each provider's documented contract: JSON token requests for GitHub and GitLab, form-encoded requests without a refresh redirect URI for Bitbucket, the GitLab refresh redirect URI, Bitbucket's plural `scopes` field, a five-minute refresh margin, single-flight refresh with lost-race recovery, stale-token replacement, RS256 App JWTs, repository-scoped installation tokens, and installation owner and permission checks. Portfolio requests read-only scopes, supports GitHub Enterprise Server and self-managed GitLab hosts, keeps sign-in state server-side and single-use, sends tokens to Git in a URL-scoped header instead of the clone URL, and supports Azure DevOps through Entra ID.

## How Portfolio reads audits from every provider

Sign-in only decides how a credential is obtained. Retrieval is identical for every provider and method:

1. **Discover.** The connection lists the namespace's repositories through the provider API; for a GitHub App, exactly the installation's repositories. An administrator selects which to follow.
2. **Fetch.** Each selected repository syncs its tracked branch on its own interval. Before every fetch, the credential broker returns a valid token, refreshing or minting one if needed. Git receives it only through environment configuration scoped to that repository URL, using each provider's documented scheme: `x-access-token` (GitHub), `oauth2` (GitLab), `x-token-auth` (Bitbucket OAuth), or a bearer header (Entra ID).
3. **Read.** Committed audit shards, intent registries, plans, and memory are read from Git objects at one commit. No checkout or code execution occurs. See [Spaces](spaces.md).
4. **Combine.** Every repository's accepted view is published to the same store, so Spaces, workspaces, intents, initiatives, attention, and token usage roll up across GitHub, GitLab, Bitbucket, Azure DevOps, and other Git hosts in one enterprise view.

A provider outage or expired sign-in affects only that connection's repositories; the others keep syncing, and the affected ones keep their last accepted view.

## Supported connections

| Provider | What to enter | Read permissions | Hosting |
| --- | --- | --- | --- |
| GitHub | Organization name, host, and access token; optionally choose an existing GitHub CLI session | Fine-grained token with repository **Contents: Read** and access to the selected organization's repositories. Organization approval or SSO authorization may also apply. | GitHub.com and GitHub Enterprise Server over HTTPS |
| GitLab | Group path, host, and personal access token | `read_api` and `read_repository`; the token's user must have access to the projects | GitLab.com and self-managed HTTPS hosts |
| Bitbucket Cloud | Workspace slug, Atlassian account email, and API token | `read:repository:bitbucket` | Bitbucket Cloud |
| Azure DevOps Services | Organization name and personal access token | **Code: Read**, with access to the organization's repositories | `dev.azure.com` |
| Other Git host | Clone URL and optional branch | The dashboard server's existing SSH key or HTTPS credential helper | Standard SSH/HTTPS Git, including compatible Gitea, Forgejo, Bitbucket Data Center, Azure DevOps Server, and CodeCommit endpoints |

Self-managed GitHub and GitLab addresses must be HTTPS origins, such as `https://git.company.example`, without an API path. GitLab group paths may contain nested subgroups, such as `engineering/platform`. Subgroup projects are included; projects merely shared into the group are excluded.

Azure DevOps lists repositories across accessible projects in the organization. Bitbucket uses API tokens, not legacy app passwords. Generic Git connections do not enumerate organizations. Provider installations under a URL subpath should use the generic Git option.

Use an ordinary clone URL without an embedded password, token, query string, or fragment. The repository dialog also accepts a local Git directory.

## Connection behavior

1. Choose the provider and enter the organization's access information.
2. **Find repositories** validates access before saving the connection.
3. Search the loaded list, select up to 50 repositories, and load additional pages as needed.
4. **Connect selected repositories** re-reads each selected repository's metadata and checks its organization membership before registering it.
5. Each repository follows its default branch at connection time and syncs every minute by default. Repository management shows sync failures, missing audits, and its current branch.

Empty and disabled repositories cannot be selected. Archived repositories can be read. A repository already connected through that organization is identified in the picker. If an existing generic or legacy repository has the same clone URL and branch, selecting it attaches the verified provider connection without creating a second repository.

The picker preserves failed selections when some repositories fail to connect. Successful selections become connected. Tokens expire independently of cached audit data: a later authentication failure retains the last accepted audit view and displays a sync error.

**Connected organizations → Update access** validates replacement credentials and keeps the connection ID, so existing repository references continue to work. Saved tokens and account emails are never prefilled or returned to the browser. The dashboard supports up to 50 saved organization connections and 50 configured repositories overall.

## Credential storage and transport

Connection metadata and encrypted secrets are stored in `.data/provider-connections/`. The 256-bit AES-GCM key is `.data/provider-secrets.key`. Both key and record files are mode `0600`; the directory is mode `0700` when created. Authenticated encryption binds the secret to the connection identity, provider, host, namespace, and authentication mode.

Include the key and encrypted connection files together in a protected dashboard backup. A missing or damaged key is reported rather than silently replaced while encrypted connections exist. The dashboard OS user can access both the key and encrypted records; this local vault is not a separate managed secrets service.

Provider API and sign-in requests use authorization headers and refuse redirects. Tokens do not appear in repository configuration, clone URLs, command-line arguments, Git cache configuration, browser storage, or API responses. Git fetch authorization uses environment-only Git configuration scoped to the validated repository URL, with redirects disabled. The GitHub CLI alternative uses the server's existing `gh` credential helper for the selected host.

Generic Git URLs continue to use the dashboard server's credentials. No checkout, submodule recursion, repository hooks, or source-code execution is required to read committed audit blobs.

Only workspace administrators can list organization connections, enumerate provider repositories, or manage credentials. Normal project membership continues to scope repository and leadership data. Browser mutations require the existing dashboard CSRF token; shared deployments require dashboard authentication and an HTTPS public origin.

## API

```text
GET    /api/providers
GET    /api/provider-connections
POST   /api/provider-connections
GET    /api/provider-connections/:id/repositories?cursor=...
POST   /api/provider-connections/:id/connect
POST   /api/provider-apps
DELETE /api/provider-apps/:id
POST   /api/provider-oauth/start
GET    /api/provider-oauth/callback?code=...&state=...
```

`GET /api/providers` returns providers with their sign-in methods, saved connections, configured applications (public metadata only), and the OAuth callback URL. `POST /api/provider-apps` takes `provider`, `host`, `kind` (`oauth` or `github-app`), and either `clientId`, `clientSecret`, and optional Entra `tenant`, or `appId`, `slug`, and `privateKey`. `POST /api/provider-oauth/start` takes `provider`, `host`, and `namespace` and returns `authorizeUrl`. The callback is the only route that does not require a dashboard session; it accepts only a pending single-use state.

Creation takes `provider`, `namespace`, `host`, `authentication` (`token`, `github-cli`, or `github-app`; OAuth connections are created by the callback), and, for token authentication, `token`. Bitbucket also requires `email`. The response contains public connection metadata, a repository page, and an opaque `nextCursor` when more results are available.

Selection takes only repository keys:

```json
{"repositories":["checkout","catalog"]}
```

Keys are repository names for GitHub, project IDs for GitLab, slugs for Bitbucket, and repository UUIDs for Azure DevOps. Clients cannot supply clone URLs or credential references through this endpoint. Repository membership is validated by the adapter before server-side references are attached.

The legacy `/api/github/*` endpoints remain available for compatibility. The active UI uses the provider connection endpoints.

## Provider references

- [GitHub organization repositories](https://docs.github.com/en/rest/repos/repos#list-organization-repositories) and [personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens).
- [GitLab group projects](https://docs.gitlab.com/api/groups/#list-projects) and [personal access tokens](https://docs.gitlab.com/user/profile/personal_access_tokens/).
- [Bitbucket repository API](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-repositories/) and [using API tokens](https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/).
- [GitHub OAuth Apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps), [GitHub App installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation), [GitLab OAuth 2.0](https://docs.gitlab.com/api/oauth2/), [Bitbucket OAuth](https://developer.atlassian.com/cloud/bitbucket/oauth-2/), and [Azure DevOps with Entra ID OAuth](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/entra-oauth?view=azure-devops).
- [Azure DevOps repository API](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/repositories/list?view=azure-devops-rest-7.1) and [personal access tokens](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops).

Push webhooks, choosing the namespace from the signed-in account's organizations, and native organization enumeration for other Git servers are separate follow-up work. Provider access and representative colleague audit files still need a real integration check when available.
