# Remotes at the customer's own address: the catalogue wire

Status: Nessie side built on 2026-11-17. Nessie accepts, projects and connects
the remote shape below; the catalogue repository
(`UnlikeOtherAI/nessie-mcp-catalog`) does not publish it yet. Its entries for
the six services follow in a separate change once this Nessie revision is
deployed, because a Nessie that does not know `connectionFields` refuses the
whole manifest (the wire is strict). The standard is
[MCP connectors](../../standards/mcp-connectors.md) → "Remotes at the
customer's own address".

## The remote shape

A remote in `entries[].remotes[]` keeps every existing member and gains one
optional member, `connectionFields`. With it, `url` is an address template;
without it, `url` is a credential-free HTTPS URL exactly as before.

```ts
type Remote = {
  id: string
  transport: 'http' | 'sse'
  url: string                       // a template when connectionFields is present
  connectionFields?: ConnectionField[]
  auth: {
    method; headerName; valuePrefix; hint; scopes     // unchanged
    authorizationUrl?: string       // OAuth only, with tokenUrl: where sign-in happens
    tokenUrl?: string               // when the vendor publishes no discovery metadata
    grant?: 'authorization_code' | 'client_credentials'   // a service account: tokenUrl only
    resourceIndicator?: boolean     // false where the server refuses RFC 8707 `resource` (Entra v2)
  }
  version: string | null            // unchanged
}

type ConnectionField = {
  key: string        // /^[a-z][A-Za-z0-9]{0,31}$/, never "apiKey", unique in the remote
  kind: 'subdomain' | 'host' | 'server_url' | 'mcp_url'
    | 'company_id' | 'server_name' | 'database_name' | 'schema_name'
  pattern: string    // an anchored regular expression: starts with ^ and ends with $
  example: string    // shown as the placeholder; must itself be a valid value
  required: true     // a field that stands in an address is always required
}
```

`kind` takes any value of the shared vocabulary
(`packages/schemas/src/connection-fields.ts`), but only the kinds above may
stand in an address, and a remote's fields exist only to build its address.
At most eight fields. The rules Nessie applies (`remoteAddressTemplateIssue`),
any one of which refuses the manifest:

- The template is `https://<host><path>` or `{field}<path>`, with no query or
  fragment.
- Every `{placeholder}` names a declared field, and every declared field
  appears in the template.
- `subdomain` fills the whole first host label, and at least two literal
  labels follow it: `https://{instance}.service-now.com/...`.
- `host` fills the whole host (`https://{accountHost}/...`); `server_url`
  fills the whole origin (`{baseUrl}/...`); `mcp_url` is the whole template
  (`{serverAddress}`).
- `company_id`, `server_name`, `database_name` and `schema_name` each fill one
  whole path segment (`/mcp/{serverName}`), never part of one.
- Each field's `example` passes its kind and pattern, and the template filled
  with the examples is a valid address.

`auth.authorizationUrl` and `auth.tokenUrl` are optional and come as a pair
on an `oauth2` remote only. On a remote with `connectionFields` they are
templates of those same fields under the same placement rules (they need not
use every field); on a plain remote they are fixed HTTPS addresses. Nessie
then signs in with a static flow: the person's own registered client, or the
operator's for that issuer ([sign-in clients](sign-in-clients.md)). Without
them Nessie discovers the sign-in from the MCP address (RFC 9728/8414), as
today.

`grant: "client_credentials"` makes a service account sign in at `tokenUrl`
alone (no `authorizationUrl`): the person enters its client ID and secret and
Nessie fetches and renews the token server-side. On a remote with
`connectionFields`, a scope that names a field is an address template of
those fields under the same rules (`https://{environmentHost}/.default`) and
is filled per connection; other scopes are sent as written, and a remote
without fields keeps its scopes exactly as before. `grant` and
`resourceIndicator` belong to `oauth2` only.

The `materialDigest` is computed as today, over `identity`, `remotes` and
`packages`, so it covers `connectionFields`. An approval's `testedRemoteIds`
names the templated remote's `id` as for any other remote.

## What each value may be

| Kind | A value is | Example |
|---|---|---|
| `subdomain` | one DNS label, lower-cased: letters, digits, inner hyphens | `acme` |
| `host` | a host name of two or more labels, lower-cased, no port | `contoso.crm4.dynamics.com` |
| `server_url` | an HTTPS origin, a port allowed, nothing after it | `https://odoo.example.com` |
| `mcp_url` | a whole HTTPS address with a path; no user, query or fragment | `https://acme-12345.zohomcp.com/mcp/message` |
| `company_id` | letters, digits, `_` and `-`, up to 64 | `9130355377388236` |
| `server_name`, `database_name`, `schema_name` | a first character of a letter, digit or `_`, then letters, digits, `_`, `.`, `$` and `-`, up to 255 | `now-assist-mcp` |

The field's own `pattern` then applies to the value as normalised. Use it to
pin a vendor domain where one exists. Every filled address also passes the
SSRF guard when a person connects and on every call.

## The six services

Patterns are shown as regular expressions; in JSON each backslash is doubled.

| Service | `url` | Fields |
|---|---|---|
| ServiceNow | `https://{instance}.service-now.com/sncapps/mcp-server/mcp/{serverName}` | `instance` `subdomain`; `serverName` `server_name` |
| Microsoft Dynamics 365 / Dataverse | `https://{environmentHost}/api/mcp` | `environmentHost` `host`, pattern `^[a-z0-9-]+\.crm[0-9]*\.dynamics\.com$` |
| Snowflake | `https://{accountHost}/api/v2/databases/{database}/schemas/{schema}/mcp-servers/{serverName}` | `accountHost` `host`, pattern ending `\.snowflakecomputing\.com$`; `database` `database_name`; `schema` `schema_name`; `serverName` `server_name` |
| Databricks | `https://{workspaceHost}/ai-gateway/mcp-services/{serviceName}` | `workspaceHost` `host`, pattern ending in `cloud.databricks.com`, `azuredatabricks.net` or `gcp.databricks.com`; `serviceName` `server_name` |
| n8n | `https://{instanceHost}/mcp-server/http` | `instanceHost` `host`, pattern `^.+$` (self-hosted: no vendor domain) |
| Zoho CRM | `{serverAddress}` | `serverAddress` `mcp_url`, pattern `^https://.+$` unless Zoho documents its hosts |

ServiceNow's entry also names its sign-in addresses, `https://{instance}.service-now.com/oauth_auth.do`
and `https://{instance}.service-now.com/oauth_token.do`. Snowflake's would be
`https://{accountHost}/oauth/authorize` and `https://{accountHost}/oauth/token-request`
if its MCP server publishes no discovery metadata; the other four discover
theirs from the MCP address ([sign-in clients](sign-in-clients.md)).

The patterns are the catalogue repository's to finalise against each vendor's
documentation; the shapes are what Nessie accepts. For hosts with no fixed
vendor domain (n8n, possibly Zoho), safety rests on the SSRF guard, on the
person connecting their own system, and on the credential being sealed with
that address. Snowflake account hosts write underscores as hyphens, as
Snowflake's own URLs do.

Most of these need a registered OAuth client (ServiceNow has no dynamic
registration; Dataverse needs an Entra app allowlisted per environment). That
is unchanged by this shape and covered in [Sign-in clients](overview.md#sign-in-clients).

## One complete entry: ServiceNow

This is the entry Nessie's tests parse
(`packages/mcp-manage/test/fixtures/owned-catalog/servicenow-entry-v1.json`),
including its computed `materialDigest`. The `sourceRefs` member follows the
catalogue repository's own curation convention; its `digest`, `revision` and
`license` here are placeholders that repository fills in.

```json
{
  "id": "remote:servicenow/mcp-server",
  "identity": {
    "kind": "remote",
    "providerId": "servicenow",
    "component": "mcp-server"
  },
  "sourceRefs": [
    {
      "sourceId": "nessie-curation",
      "nativeId": "servicenow",
      "revision": "curation-2026-11-17",
      "path": "curation/entries.json",
      "url": "https://www.servicenow.com/docs/r/intelligent-experiences/create-mcp-server.html",
      "digest": "0000000000000000000000000000000000000000000000000000000000000000",
      "license": "LicenseRef-vendor-documentation"
    }
  ],
  "metadata": {
    "name": "servicenow",
    "displayName": "ServiceNow",
    "description": "Resolve IT incidents and automate enterprise service workflows through the MCP server your ServiceNow instance hosts.",
    "vendor": "ServiceNow",
    "websiteUrl": "https://www.servicenow.com",
    "repositoryUrl": null,
    "documentationUrl": "https://www.servicenow.com/docs/r/intelligent-experiences/create-mcp-server.html",
    "categories": [
      "customer_support"
    ],
    "tags": [
      "itsm",
      "incidents"
    ]
  },
  "remotes": [
    {
      "id": "instance-mcp-server",
      "transport": "http",
      "url": "https://{instance}.service-now.com/sncapps/mcp-server/mcp/{serverName}",
      "connectionFields": [
        {
          "key": "instance",
          "kind": "subdomain",
          "pattern": "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$",
          "example": "acme",
          "required": true
        },
        {
          "key": "serverName",
          "kind": "server_name",
          "pattern": "^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$",
          "example": "now-assist-mcp",
          "required": true
        }
      ],
      "auth": {
        "method": "oauth2",
        "headerName": null,
        "valuePrefix": null,
        "hint": "Register Nessie as an OAuth application in your ServiceNow instance with the redirect URI Nessie shows, then enter its client ID and secret; ServiceNow offers no dynamic client registration.",
        "scopes": [],
        "authorizationUrl": "https://{instance}.service-now.com/oauth_auth.do",
        "tokenUrl": "https://{instance}.service-now.com/oauth_token.do"
      },
      "version": null
    }
  ],
  "packages": [],
  "lifecycle": "active",
  "materialDigest": "57b032038fcf9eb250385d6bc34a683939d250fc35fb6374c1264d6ab04c5e64",
  "nessieApproved": false,
  "madeByNessie": false,
  "approval": null,
  "authorship": null
}
```

Connecting it, a person enters `acme` and `now-assist-mcp`; Nessie creates the
connection at
`https://acme.service-now.com/sncapps/mcp-server/mcp/now-assist-mcp` and, with
no client for ServiceNow, asks for the person's own: the app they registered in
that instance (Application Registry, with the redirect URI Nessie shows). It
signs in at `https://acme.service-now.com/oauth_auth.do`, exchanges the code at
`https://acme.service-now.com/oauth_token.do`, and seals both the client and
the token with those two values.
