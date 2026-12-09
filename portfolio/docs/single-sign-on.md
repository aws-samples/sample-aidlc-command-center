# Single sign-on

[Command Center](../../README.md) › [Portfolio](../README.md) › Single sign-on · [Deployment](../../docs/deployment.md) · [Operations and API](technical-reference.md)

A team-hosted Portfolio can sign people in with your organization's identity provider (IdP) through OpenID Connect (OIDC). Any IdP that publishes OIDC discovery works, for example Microsoft Entra ID, Okta, Auth0, Keycloak, Google Workspace, or Amazon Cognito. SAML-only IdPs need an OIDC bridge.

Single sign-on is for signing in to the dashboard. It is separate from [repository connections](provider-connections.md), which give the server read access to GitHub, GitLab, Bitbucket, or Azure DevOps.

## How it works

1. The sign-in card lists every configured provider. Choosing one opens `/api/sso/start?provider=<id>`.
2. Portfolio redirects the browser to the IdP using the authorization code flow with PKCE (`S256`), a random `state`, and a `nonce`. It also sets a short-lived `aidlc_sso` cookie that ties the `state` to that browser.
3. The IdP redirects back to `/api/sso/callback`. Portfolio accepts the callback only if the `state` is unused, younger than 10 minutes, and matches the browser's `aidlc_sso` cookie. Only then does it exchange the code.
4. Portfolio verifies the ID token's signature against the IdP's published keys, plus its issuer, audience, nonce, expiry, and issue time.
5. Portfolio reads the groups claim and maps the groups to a role and projects (see [Mapping groups to access](#mapping-groups-to-access)). If no mapping matches, sign-in is refused.
6. Portfolio sets the usual `aidlc_session` cookie (`HttpOnly`, `SameSite=Strict`, and `Secure` behind an HTTPS public origin) and returns the browser to the dashboard.

Portfolio keeps the groups in the session, not the role. It re-reads the configuration on every request, so editing or removing a mapping changes access straight away. Group changes made in the IdP apply the next time the person signs in. Sessions are held in memory, so restarting the server signs everyone out.

## 1. Register Portfolio with your IdP

Create a **web** application (a confidential client) in your IdP:

| Setting | Value |
| --- | --- |
| Grant type | Authorization code, with PKCE |
| Redirect (callback) URI | `https://<public-origin>/api/sso/callback`, for example `https://portfolio.example.com/api/sso/callback` |
| Scopes | `openid profile email` |
| Groups claim | Include the user's groups (or app roles) in the **ID token** |

Notes for common IdPs:

- **Microsoft Entra ID:** the issuer is `https://login.microsoftonline.com/<tenant-id>/v2.0`. Add a `groups` claim to the ID token, or use app roles and set `"groups": "roles"`. If a user belongs to more than 200 groups, Entra stops listing them and Portfolio refuses the sign-in. Use *Groups assigned to the application* to keep the list short.
- **Okta:** the issuer is your authorization server, for example `https://<org>.okta.com/oauth2/default`. Add a `groups` claim with a filter to the ID token.
- **Keycloak:** the issuer is `https://<host>/realms/<realm>`. Add the *Group Membership* mapper to the client, with *Full group path* turned off.

Save the client secret in a file that only the service user can read:

```sh
printf '%s' '<client-secret>' > /etc/aidlc-portfolio/sso-client-secret
chmod 600 /etc/aidlc-portfolio/sso-client-secret
```

Portfolio refuses to start if the secret file can be read by its group or by other users. A public client with PKCE only can leave out `clientSecretFile`.

## 2. Write the configuration

Start from [`sso.example.json`](sso.example.json) and save it outside the clone and the data directory, readable only by the service user:

```json
{
  "sessionHours": 8,
  "providers": [
    {
      "id": "company",
      "label": "Sign in with Example Corp",
      "issuer": "https://login.example.com/oauth2/default",
      "clientId": "<client-id>",
      "clientSecretFile": "/etc/aidlc-portfolio/sso-client-secret",
      "required": { "anyOf": ["aidlc-portfolio-users"] },
      "mappings": [
        { "anyOf": ["aidlc-portfolio-admins"], "role": "admin", "projects": ["*"] },
        { "anyOf": ["aidlc-portfolio-users"], "role": "viewer", "projects": ["payments-platform"] }
      ]
    }
  ]
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `sessionHours` | no (8) | Session length, from 1 to 24 hours. |
| `providers[].id` | yes | 1–32 lowercase letters, digits, or dashes. Used in `/api/sso/start?provider=<id>`. |
| `providers[].label` | yes | Button text on the sign-in card. |
| `providers[].issuer` | yes | The `https://` issuer. It must exactly match the `issuer` in the IdP's `/.well-known/openid-configuration`. |
| `providers[].clientId` | yes | The application's client ID. |
| `providers[].clientSecretFile` | no | Path to a `chmod 600` file holding the client secret. |
| `providers[].scopes` | no | Defaults to `["openid", "profile", "email"]`. Must include `openid`. |
| `providers[].claims` | no | Claim names for `subject`, `name`, `email`, and `groups`. Defaults: `sub`, `name`, `email`, `groups`. Exact names such as `https://example.com/roles` work, and so do dotted paths such as `realm_access.roles`. |
| `providers[].required.anyOf` | no | The user must be in at least one of these groups, or sign-in is refused. |
| `providers[].mappings` | yes | One to 100 mappings from groups to a role and projects. |

You can configure up to ten providers.

## Mapping groups to access

Every mapping whose `anyOf` contains one of the user's groups applies:

- The user gets the **highest** matching role: `admin`, then `reviewer`, then `viewer`.
- The user can see the **union** of the matching `projects`. `"*"` means every workspace.
- If no mapping matches, or a `required` group is missing, sign-in is refused with *Your account is not in a group allowed to use this dashboard.*

The roles and project scoping are the same as for [access tokens](../../docs/deployment.md#22-create-the-access-file). Connecting organizations, global collection, and rebuild need `admin` with `projects: ["*"]`.

## 3. Start Portfolio

Pass `--sso-config` with an HTTPS `--public-origin`. You can also keep `--auth-file`, so access tokens for API clients and break-glass administrators keep working alongside single sign-on:

```sh
bun run serve:portfolio \
  --data /srv/aidlc-portfolio/data \
  --sso-config /etc/aidlc-portfolio/sso.json \
  --auth-file /etc/aidlc-portfolio/users.json \
  --public-origin https://portfolio.example.com \
  --port 4380
```

- With only `--sso-config`, the sign-in card shows only the provider buttons.
- With both files, it shows the buttons and the access-token form.
- An invalid configuration stops the server at startup with *Single sign-on configuration is invalid: …*. If the file becomes invalid while the server is running, sign-in and SSO requests fail closed until you fix it.

Keep Portfolio on loopback behind the TLS reverse proxy described in the [deployment guide](../../docs/deployment.md#23-run-the-server). The proxy must forward the original `Host` header, because Portfolio builds the callback URI from it.

## Limits

- Signing out ends the Portfolio session only. It does not sign the person out of the IdP.
- Sign-in attempts are limited to ten per minute per client address. Access tokens and single sign-on share this limit.
- Portfolio reads groups only from the ID token. It does not call the IdP's user-info or directory APIs.
- Tests: `tests/sso-server.test.ts` (end-to-end flow against an in-process IdP), `tests/oidc.test.ts`, `tests/sso-config.test.ts`, and `tests/sessions.test.ts`.
