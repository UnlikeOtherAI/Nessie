# Sign-in clients the person brings

Status: built on 2026-11-17 on the Nessie side. A vendor that will not register
a client for Nessie by itself can still be connected: the person registers an
app at the vendor and enters its client id and secret, in the chat card or the
Apps connect dialog, with one form and one writer
([MCP connectors](../../standards/mcp-connectors.md) → "A person's own
sign-in client"). Nothing here was tried against a real vendor account.

## How it works

- Connect answers `needs_client` when the sign-in has no client: a static
  entry (named sign-in addresses, `clientSource: 'operator_or_instance'`) with
  no operator client for that issuer, or a dynamic one whose authorization
  server has no registration endpoint, no client metadata document support
  and no operator client.
- The answer carries the redirect URI to register at the vendor. The form
  shows it, the app's connection fields (filled with what the person already
  typed) and the client id and a masked secret.
- `storeOwnOAuthClient` seals the client with the values it was made for, on
  the person's own connection only, and the sign-in starts with it. A
  different instance's values never use it.
- Per-instance sign-in addresses come from the filled template where a
  catalogue remote names them (ServiceNow's `/oauth_auth.do` and
  `/oauth_token.do` on the instance host,
  [templated remotes](templated-remotes.md)).

## The services whose sign-in names a registered app or an admin step

From [services.md](services.md). "Unblocked" means the person's own client
reaches the sign-in through this path once the service's catalogue entry or
definition exists; the vendor's own steps (an admin enabling MCP, a paid seat)
still apply.

| Service | Kind | Own client unblocks it? | Why |
| --- | --- | --- | --- |
| ServiceNow | Connector | Yes | The entry names the per-instance sign-in addresses; the client is registered in the person's instance |
| Zoom | Connector | Yes | A manually registered Zoom app is a pre-registered client for discovery, or the entry names Zoom's fixed addresses |
| Dropbox | Connector | Yes | A registered Dropbox app is the client |
| Box | Connector | Yes, after Box's admin step | The admin issues the custom OAuth credentials the person enters |
| Asana | Connector | Yes | A pre-registered client id and secret |
| Gong | Connector | Yes, after Gong's admin step | The tech admin's registered integration; a paid seat is still required |
| Docusign | Connector | Yes | The integration key, its secret and the redirect URI are the client |
| GitHub | Connector | Yes | A GitHub OAuth App the person registers |
| Canva | Connector | Yes | The registered Canva app, with MCP enabled in it |
| Azure DevOps | Connector | Yes, if its server publishes discovery metadata | An Entra app registration is the client |
| Microsoft Azure | Connector | Yes, if its server publishes discovery metadata | An Entra app registration is the client |
| Microsoft Dynamics 365 / Dataverse | Connector | Yes, after the environment admin allowlists the app | The entry names Entra's sign-in addresses and the scope `https://{environmentHost}/.default`, filled per connection; the Entra app needs the Dynamics CRM `mcp.tools` permission |
| Zendesk | API app | Yes (already in the card, now in Apps) | The OAuth client from the person's Zendesk account; the Bridge enrolment concerns Zendesk's MCP, not the API |
| QuickBooks Online | API app | Yes (already in the card, now in Apps) | An Intuit developer app; the pilot and IP allowlist concern Intuit's hosted MCP, not the API |
| Shopify | API app | Yes (already in the card, now in Apps) | An app created for the store in Shopify's developer dashboard |
| LinkedIn | API app | Partly | Member scopes work with the person's app; organisation scopes need LinkedIn to approve that app |
| Datadog | Connector | Yes, by token | The entry signs in with a Datadog personal or service access token as a bearer token; OAuth also works once the customer's org admin adds Nessie's redirect URI |
| Apollo.io | Connector | Yes, by key | The entry signs in with an Apollo master API key in `X-Api-Key`; partner OAuth stays a later option |
| MongoDB Atlas | Connector | Yes, by service account (unverified end to end) | The entry signs in with the MCP configuration's service account through the client-credentials grant; see below |
| Vercel | API app | Not needed | The API app signs in with a personal token; the client approval concerns Vercel's MCP |
| Square | API app | Not needed | A personal access token; the allowlist concerns Square's MCP |
| BambooHR | API app | Not needed | An API key |
| Slack, Microsoft Teams, Outlook Mail and Calendar, OneDrive, SharePoint, WhatsApp Business, Gmail, Google Calendar | Built-in | Not through this path | They connect on their Integrations page with Nessie's own registered apps |

Services that register clients themselves (Calendly, Klaviyo, Supabase, Deel,
Clay through dynamic registration; Typeform through Nessie's client metadata
document) need no client from the person.

## Ways in besides the person's own OAuth app

Checked against each vendor's documentation on 2026-11-17. Each block is the
remote the catalogue repository publishes, in the
[templated remotes](templated-remotes.md) shape; `id`, `version` and the
entry around it follow that repository's conventions.

### Microsoft Dynamics 365 / Dataverse: a per-environment Entra scope

Dataverse's MCP server is at `https://<your org URL>/api/mcp`; a custom
client is an Entra app with the Dynamics CRM `mcp.tools` permission, whose
client ID the environment admin adds to the allowed clients (Power Platform
admin center › Settings › Product › Features › Dataverse Model Context
Protocol) ([Dataverse MCP](https://learn.microsoft.com/en-us/power-apps/maker/data-platform/data-platform-mcp),
[other clients](https://learn.microsoft.com/en-us/power-apps/maker/data-platform/data-platform-mcp-other-clients)).
Microsoft does not state the authorize and token addresses or the scope
string; the entry uses Entra's multi-tenant v2 addresses and the resource's
`.default` scope, filled from the environment host. Entra v2 refuses the RFC
8707 `resource` parameter, so the entry turns it off.

```json
{
  "transport": "http",
  "url": "https://{environmentHost}/api/mcp",
  "connectionFields": [
    { "key": "environmentHost", "kind": "host", "pattern": "^[a-z0-9-]+\\.crm[0-9]*\\.dynamics\\.com$",
      "example": "contoso.crm4.dynamics.com", "required": true }
  ],
  "auth": {
    "method": "oauth2", "headerName": null, "valuePrefix": null,
    "hint": "Register an Entra app with the Dynamics CRM mcp.tools permission, add its client ID to the environment's allowed MCP clients, then enter its client ID and secret.",
    "scopes": ["https://{environmentHost}/.default", "offline_access"],
    "authorizationUrl": "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize",
    "tokenUrl": "https://login.microsoftonline.com/organizations/oauth2/v2.0/token",
    "resourceIndicator": false
  }
}
```

### MongoDB Atlas: a service account

Atlas's remote MCP has two access models. User-delegated OAuth "works only
with AI clients that MongoDB registers in advance"; programmatic access uses an
MCP configuration, for which "Atlas creates a pair of Service Accounts"
([access models](https://www.mongodb.com/docs/mcp-server/remote-mcp/access-models/)).
The configuration's `clientId` is the service account "used to connect to the
Atlas Remote MCP", and a secret is created for it once
([MCP configuration](https://www.mongodb.com/docs/api/doc/atlas-admin-api-v2/operation/operation-getgroupmcpconfig),
[create secret](https://www.mongodb.com/docs/api/doc/atlas-admin-api-v2/operation/operation-creategroupmcpconfigsecret)).
A service account's token comes from `POST https://cloud.mongodb.com/api/oauth/token`
with HTTP Basic client authentication and `grant_type=client_credentials`,
and lasts one hour ([generate a token](https://www.mongodb.com/docs/atlas/api/service-accounts/generate-oauth2-token/)).
Nessie runs that grant server-side and fetches a new token when it expires.

Why this is sound, and what is not confirmed: the token is the documented
credential of the account Atlas made for this purpose, and the grant needs no
browser or MongoDB pre-registration. No MongoDB page shows the remote
endpoint's address or a request to it with that token; `https://mcp.mongodb.com`
is the list's endpoint. One call with a real MCP configuration settles both
before the entry is approved.

```json
{
  "transport": "http",
  "url": "https://mcp.mongodb.com",
  "auth": {
    "method": "oauth2", "headerName": null, "valuePrefix": null,
    "hint": "Create an MCP configuration in Atlas and a secret for its service account, then enter the client ID and secret.",
    "scopes": [],
    "grant": "client_credentials",
    "tokenUrl": "https://cloud.mongodb.com/api/oauth/token"
  }
}
```

### Datadog: an access token, or the customer's own redirect allowlist

Datadog's MCP server is at `https://mcp.<site>/v1/mcp` (US1
`https://mcp.datadoghq.com/v1/mcp`, EU1 `https://mcp.datadoghq.eu/v1/mcp`;
US1-FED and US2-FED not supported). Besides OAuth it accepts API and
application keys as `DD_API_KEY` and `DD_APPLICATION_KEY` headers, and "a
Personal or Service Access Token" passed "as a bearer token in the
`Authorization` header" ([setup](https://docs.datadoghq.com/mcp_server/setup.md)).
The entry uses the bearer token: one secret, scoped to a service account,
through the existing key form. Two separate key headers would need a second
credential, which no Nessie sign-in has. For OAuth instead, nothing is needed
from UnlikeOtherAI: the customer's Datadog admin opens "MCP OAuth Redirect
URLs in Organization Settings" and adds `https://api.nessie.works/api/mcp/oauth/callback`.

```json
{
  "transport": "http",
  "url": "https://{siteHost}/v1/mcp",
  "connectionFields": [
    { "key": "siteHost", "kind": "host",
      "pattern": "^mcp\\.(us3\\.|us5\\.|ap1\\.|ap2\\.|uk1\\.)?datadoghq\\.(com|eu)$",
      "example": "mcp.datadoghq.com", "required": true }
  ],
  "auth": {
    "method": "bearer", "headerName": null, "valuePrefix": "Bearer ",
    "hint": "Create a service access token for a Datadog service account and enter it as the key.",
    "scopes": []
  }
}
```

### Apollo.io: an API key

Apollo's MCP server is `https://mcp.apollo.io/mcp`; headless clients "Send
the key in the `X-Api-Key` header on every request", and "Apollo MCP needs a
master key" (scoped keys answer `403 API_INACCESSIBLE`). Requests with a key
"act as your workspace's longest-standing active admin"
([Apollo MCP](https://docs.apollo.io/docs/apollo-mcp)), so the connection
should be shared deliberately. Partner OAuth ("register an OAuth app" through
a partnership with Apollo) is a later option for per-user access, not needed
for the key.

```json
{
  "transport": "http",
  "url": "https://mcp.apollo.io/mcp",
  "auth": {
    "method": "api_key", "headerName": "X-Api-Key", "valuePrefix": null,
    "hint": "Create a master API key in Apollo and enter it as the key. Requests act as the workspace's longest-standing admin.",
    "scopes": []
  }
}
```

