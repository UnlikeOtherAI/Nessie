# Supported apps: the 100 services and API-first apps

Status: plan, 2026-11-17. Built so far:

- Steps 1 and 2: the API app engine, connection fields (Odoo moved onto
  them), Basic, OAuth and credential-in-the-address sign-in, nested bodies,
  fixed values, listed objects, fixed authorization parameters, form bodies
  and fields in paths and headers, and seventeen definitions; Twilio and
  WhatsApp Business are API apps on the person's own account rather than
  built-ins ([API apps](../../standards/api-apps.md)).
- Step 3 for the products the connectors already cover: Gmail, Google
  Calendar, Google Meet, Google Drive, Google Docs, Google Sheets, Google
  Slides, Outlook Mail, Outlook Calendar, Microsoft Teams, OneDrive,
  SharePoint, Microsoft Excel and Slack are built-in rows beside Xero and
  Google Analytics. Agents read a person's imported Slack messages and post as
  the person after approval, and the five Microsoft 365 products got their
  agent tools, permission picker and Teams call links in the same change
  ([Microsoft 365](../../standards/microsoft-365.md)). Drive, Docs, Sheets and
  Slides got their Google capabilities and tools
  ([services](services.md#google-drive-docs-sheets-and-slides-as-built)); they
  are offered only once the operator lists their capabilities as approved for
  the Google sign-in ([Google Workspace](../../standards/google-workspace.md#approved-capabilities)).
- Step 4 for the fixed-address connectors: 61 curated in the catalogue
  repository, none approved. For the six with a customer's own address, Nessie
  accepts a remote whose address is a template filled from connection fields
  ([the wire shape](templated-remotes.md)); the catalogue does not publish
  those entries yet.
- Nessie's app manifest: every built service is one JSON file in
  `packages/nessie-apps/apps/` (96 of the 100, plus Odoo, Context7,
  deep.agent Crawl and Nessie's products), written to the catalogue at deploy
  by `sync:apps` ([App Store](../../standards/app-store.md) → "Nessie's apps").
  The 67 connectors are Nessie's own rows, reviewed by Nessie, whatever the
  public catalogue holds; the four Google document services still being built
  are its `PENDING` list.

The per-service decisions are in [services.md](services.md); the list as
supplied is [services.json](services.json).

## Table of Contents

- This overview: the goal, the three kinds of supported app, and the order of work.
- [The 100 services](services.md): the kind, address, sign-in and catalogue state chosen for each service.
- [Remotes at the customer's own address](templated-remotes.md): the catalogue wire shape for an address template and its fields, with a complete ServiceNow entry.
- [Sign-in clients](sign-in-clients.md): the person's own registered client in Apps and the card, and which services it unblocks.

## Goal

Every service in the list is one app a person finds on Apps and an agent can
offer in a conversation as supported by Nessie, including the services Nessie
already connects with its own code and the ones that have an API and no usable
MCP server. `app_search` returns them in its first tier; the unreviewed public
catalogue stays behind the helper check.

## Where things stand

- The Apps catalogue is `McpCatalogEntry`. Rows come from the owned catalogue
  (`UnlikeOtherAI/nessie-mcp-catalog`, 44,493 entries, synced by
  `packages/mcp-manage/src/owned-catalog/`) and from Nessie's app manifest
  (`packages/nessie-apps`, synced at deploy), which replaced the two seeds.
- No owned-catalogue entry is approved today, so an agent's search has no
  reviewed connector for GitHub, Notion or any other third-party service.
  Approval needs evidence in the catalogue repository: a tested remote, at most
  30 days old, with declared sign-in (`owned-catalog/material.ts:42-71`).
- Of the 100: 31 have a vendor-owned catalogue entry with the listed endpoint,
  10 have one with a different endpoint, 59 have none.
- Nessie's own connectors (Google Workspace, Microsoft 365, Slack, Meta
  channels, telephone and SMS) are cards on the Integrations shelf
  (`INTEGRATION_SLUGS`, `packages/schemas/src/accounts.ts`). They are not
  catalogue rows, so `listStoreApps` and `app_search` cannot return them.
- A service with no MCP endpoint cannot be a row. The owned-catalogue mapping
  drops an entry without a usable remote (`owned-catalog/mapping.ts:18-23`),
  and the one in-process transport, `first_party`, is a closed list of three
  hand-written providers (`packages/schemas/src/mcp.ts:233`).
- There is no generic way to call a vendor API. `packages/connectors` (tool
  bundles), `worker/src/run/tool-http.ts` and `planToolDispatch` are an
  unfinished declarative path with no production caller.

## Three kinds of supported app

One catalogue, three ways a row gets its tools.

| Kind | What it is | Where its row comes from | Supported because |
| --- | --- | --- | --- |
| Connector | The vendor's own remote MCP server | Nessie's app manifest, in the owned catalogue's entry shape | Reviewed by Nessie: the vendor publishes the endpoint and sign-in |
| API app | Nessie calls the vendor's API in-process from a reviewed definition | Nessie's app manifest | Made by Nessie |
| Built-in | An existing Nessie connector, listed as an app | Nessie's app manifest | Built into Nessie (trust state `made`) |

A service takes the list's recommended route unless Nessie already connects it:
`mcp_plus_api` and `official_mcp` are connectors, `direct_api` is an API app,
and a service Nessie's own connector covers is a built-in.

## API apps

### The definition

A definition is a typed, schema-checked module in the Nessie repository, one
per service, in a new package `packages/api-apps`. It is code review that makes
an API app first-party, so definitions never arrive through the catalogue feed.

A definition states:

- identity and listing: slug, name, vendor, website, documentation, categories;
- sign-in: `oauth2` (authorization and token addresses, scopes, client from the
  operator or the connection), `api_key` (header name and prefix), `bearer` or
  `basic`;
- the base address, fixed or built from connection fields;
- connection fields, when the address is the customer's own: a key, a label
  and a pattern each, for example a Zendesk subdomain;
- operations: name, title, description, effect, HTTP method, path template,
  and an input schema whose every property is bound to the path, the query or
  the body;
- the operation used as the connection check.

### The executor

One executor serves every definition, in `packages/mcp-manage` beside the
existing first-party sender (`providers/first-party-http.ts`):

- The address is the definition's base plus the path template with encoded
  values. Nothing an agent supplies can change the host.
- It calls through `pinnedFetch`, follows no redirect, waits at most 30
  seconds and reads at most 2 MiB, as the first-party sender does now.
- The credential is resolved by the existing chain and placed as the
  definition says. A 401 becomes `McpAuthError`, so the existing recovery card
  and routine pause apply. 403 and 429 stay typed and are not treated as a
  revoked sign-in.
- It runs inside `buildMcpToolset`'s dispatch, so usage recording, the fresh
  grant check and disclosure (`recordMcpDisclosure`) apply unchanged.

The transport stays `first_party`. Its provider list gains one value, `api`,
and the config carries the definition. Only the manifest sync writes it.

### Effects

Operations declare `read`, `draft` or `write`. Today a first-party tool is
`read` or `draft` only (`packages/schemas/src/mcp.ts:271-272`). API apps add
`write`, because sending a message or updating a ticket is the point of many
of these services.

- Every operation is projected with an explicit-grant marker, as first-party
  tools are now.
- A `write` call always asks the person for approval through the existing
  tool-approval request, whatever the agent's policy says. An agent's policy
  can remove an approval for nothing here.
- Xero, Odoo and Google Analytics keep their own rule: no committing writes.

### Connection fields

Odoo's address-and-database form is hand-written. It becomes one mechanism:
a row declares its fields, the connect dialog and the chat card render them,
the server validates each against its pattern, builds the address, checks it
with `assertMcpUrlSafe`, and seals it with the credential. Odoo moves onto it.
Connectors with a customer-specific endpoint (ServiceNow, Dynamics, Snowflake,
Databricks, n8n, Zoho CRM) use the same fields: Nessie accepts an address
template on an owned-catalogue remote ([templated remotes](templated-remotes.md)).

## Built-ins

Each existing connector gets one manifest row with `distribution: 'builtin'`.
Connect on that row, on Apps or in a chat card, opens the connector's existing
flow; its account, status and removal stay where they are. No second
connector, no second store of the connection.

Several services share one connector: Gmail, Calendar, Meet, Drive, Docs,
Sheets and Slides are Google Workspace; Teams, Outlook, OneDrive, SharePoint
and Excel are Microsoft 365. Each still gets its own row, because a person
searches for "Google Sheets", and each row says what the connector does for
that product today. A product the connector does not yet cover is listed as
coming, not as connectable, until its operations exist. Those gaps are filled
as API operations that reuse the connector's sign-in.

## Connectors

For each connector in [services.md](services.md):

1. A curated entry in `nessie-mcp-catalog` (`curation/entries.json`) with the
   listed endpoint and the vendor's declared sign-in. Most existing entries
   declare `unknown`, which Nessie reads as no sign-in.
2. Approval evidence by that repository's own procedure.
3. The catalogue wire format and Nessie's mapping learn endpoint templates, so
   a customer-specific endpoint is a usable remote with connection fields.
   Nessie's side is built; the catalogue publishes the shape in
   [templated remotes](templated-remotes.md) once that Nessie is deployed.

## Sign-in clients

Many vendors only let a registered application sign people in. Nessie already
has three ways to supply one (`fixed-oauth-client.ts`): a client the vendor
registers on request, a client the operator configures
(`NESSIE_MCP_OAUTH_CLIENTS`), and a client the person enters in the card
("your own API app", in the card and the Apps connect dialog alike). Until
UnlikeOtherAI holds a client at a vendor, that service connects through the
person's own client or a key. Which of the rows in [services.md](services.md)
whose sign-in names a registered app, an admin step, an allowlist or a pilot
the person's own client unblocks, and why the rest it does not, is in
[sign-in clients](sign-in-clients.md). Registering Nessie's own clients is
account work at each vendor, not code.

## A person's way in

- Home: Apps. Every supported app is a row in All, and the Integrations shelf
  keeps the built-ins.
- Doorway: the connection card an agent posts when a request needs the
  service.
- User documentation and the admin release note ship with each tranche.

## Decisions taken

| Decision | Chosen | Why |
| --- | --- | --- |
| Where API definitions live | The Nessie repository | First-party must stay a fact about reviewed code, never a claim in a feed |
| Writes on API apps | Allowed, each call approved by the person | Without them Discord, Telegram or a help desk is read-only and of little use |
| One row per product or per connector | Per product | People search by product name |
| Route per service | The list's own recommendation | It was checked against vendor documentation on 2026-11-17 |
| The unfinished tool-bundle HTTP path | Removed when the executor lands | It has no production caller and would be a second way to do the same thing |

## Order of work

1. API app engine: schema, executor, effects with approval, connection
   fields, seed, and definitions that cover the shapes. Built in two
   tranches: the definition package, the executor, the `api` provider, the
   `write` effect with its approval rule, the seed, connection fields with
   Odoo moved onto them, Basic, OAuth and credential-in-the-address sign-in,
   nested bodies and lists, and five definitions: Brave Search (key, read
   only), Discord (bot token), Freshdesk (subdomain, Basic), Zendesk
   (subdomain, OAuth) and Telegram (token in the address). The own-client
   form is in the Apps connect dialog too (2026-11-17,
   [sign-in clients](sign-in-clients.md)). Still open: choosing a resource
   after an API app's sign-in.
2. The other ten API definitions. Built in a third tranche: fixed values (and
   Discord's mentions turned off with them), query parameter names, numbers,
   listed objects, a Basic half from a connection field, the `username` and
   `company_id` field kinds, and nine definitions: WordPress.com, WooCommerce,
   Shopify, Square, QuickBooks Online, Mailchimp, Vercel, BambooHR and
   LinkedIn. A fourth tranche added Twilio, WhatsApp Business and Google Ads,
   with the engine rules they need ([API apps](../../standards/api-apps.md)).
3. Built-in rows and their connect routing.
4. Connector curation in the catalogue repository, by category, and endpoint
   templates. Nessie accepts endpoint templates (built 2026-11-17); the
   catalogue entries for ServiceNow, Dataverse, Snowflake, Databricks, n8n and
   Zoho CRM are the next catalogue change.
5. Sign-in clients at the vendors, as accounts allow.

## What cannot be verified without accounts

Nothing in the list was called with a real account, and neither was anything
in this plan. A definition can be checked against the vendor's documented
responses and a local stand-in server; a real connection needs a key or a
sign-in at that vendor. Each tranche says which services it exercised for real
and which it did not.
