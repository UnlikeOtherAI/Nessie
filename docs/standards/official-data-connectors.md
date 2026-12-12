# Odoo, Google Analytics and Stripe API

The three connectors use the existing App Store,
encrypted connector store, tool projection and per-agent grants. Their owning
surfaces are `/admin/apps/odoo`, `/admin/apps/google-analytics` and `/admin/apps/stripe`; the
Connections shelf and conversational app cards link there. They are catalogue
apps, not integrated products or a second connector subsystem.

Their manifest entries (`packages/nessie-apps/apps/odoo.json`,
`google-analytics.json` and `stripe.json`, kind `first_party`) become the public entries at
deploy (`sync:apps`), with the existing `nessie` trust level. The manifest keeps each catalogue ID stable. Only that sync may write their `first_party`
transports. People cannot provide a replacement transport,
header map or tool handler. `@nessie/mcp-manage` owns the manifests and handlers
under `src/providers/`; the worker uses its unchanged first-party dispatcher.
Every write uses the first-party write class and requires approval of the exact call. Shared connections require a current explicit
agent grant. A personal connection follows the existing rule: agents may use
it only in runs its owner requested, unless the agent has an explicit denial.
The selected team and live scope checks still apply. Connecting a shared
account does not grant an agent access.

## Odoo connection and calls

This connector uses Odoo 19 or later's
[JSON-2 API](https://www.odoo.com/documentation/19.0/developer/reference/external_api.html).
The database must permit external API access. An older Odoo installation needs
a separate supported integration; this connector does not try legacy RPC.

Odoo's server address and database are connection fields
(`ODOO_CONNECTION_FIELDS`: a `server_url` field `baseUrl` and an optional
`database` field), the one mechanism API apps use
([API apps](api-apps.md#connection-fields)). The masked Apps form and the
conversation card render them with the shared `ConnectionFieldInputs`, and
submit to `POST /api/v1/integrations/mcp/instances/:instanceId/secret` or the card's
`/secret` action:

```json
{
  "secret": "<API key>",
  "connectionFields": { "baseUrl": "https://odoo.example.com", "database": "optional-database" }
}
```

`shared` retains the existing deliberate shared API-key option. The server
auth config is an API key in the Authorization bearer header. Every credential
stores one encrypted JSON envelope containing the normalized server origin,
the case-sensitive optional database and the key. User overrides therefore
cannot use another person's destination with their own key. No envelope or
credential reference is presented to members. Reconnecting requires the server
address again. A personal API key and a deliberate shared default retain the
same existing scope and live-entitlement rules as other connectors.

The `server_url` kind accepts an HTTPS origin, including a custom port,
without a URL username, password, path, query or fragment, and stores the
origin. The secure write checks the shared URL guard. The envelope is the one
Odoo always stored, so existing Odoo credentials open without a migration. Every call resolves and pins vetted public DNS
addresses again and refuses redirects. Record operations use
`/json/2/<model>/<fixed-method>`. Full mode reads method signatures from the
database's own `/doc-bearer/<model>.json` endpoint. Callers can select authorised
companies and include archived records through the validated context fields.
The database, when supplied, goes in `X-Odoo-Database`.

| Operation | Provider method | Bound |
| --- | --- | --- |
| `connection_info` | `res.users/context_get` | Current user's context; also the probe |
| `models_list` | `ir.model/search_read` | 100 model names per offset page; requires metadata access |
| `fields_get` | Selected model's `fields_get` | Selected field names or all fields, with a fixed attribute list |
| `methods_list` | Selected model's API documentation | Up to 100 public method signatures per page, with optional exact name. Requires the API documentation group. |
| `records_search` | Selected model's `search_read` | Explicit fields, structured domain, at most 100 records, offset and validated order |
| `records_read` | Selected model's `read` | At most 100 IDs and 100 explicit fields |
| `records_count` | Selected model's `search_count` | Structured domain |
| `records_create` | Selected model’s `create` | Up to 100 records in one transaction |
| `records_update` | Selected model’s `write` | Explicit IDs and field values |
| `records_delete` | Selected model’s `unlink` | Up to 100 explicit IDs |
| `sale_order_confirm`, `purchase_order_confirm`, `purchase_order_approve` | Sales and purchase workflows | Explicit order IDs, subject to the active modules and the Odoo user's permissions |

Odoo enforces account permissions, record rules and field access. A connection
probe proves the key can read its user context, not permission to every model.
Use a dedicated account with the access needed for the intended work.

App setup UI loads only when a conversation message carries its structured card
pointer; ordinary messages do not start its hooks or load its connection flow.

An Odoo conversation card asks for the address, the optional database and the
key in place, with the same fields as Apps. A key without its address is
refused before storage. When an app with connection fields is connected from
Apps instead, a successful Connect retry or direct instance probe of that same
personal instance advances only the requester's unexpired pending cards in the
selected team to the existing completion sweep. That sweep
rechecks live authority and the common effective tool policy before resuming
the run, including a final locked readiness read. Odoo and Analytics setup
preserves any explicit tool denials made while the connection was pending;
personal setup does not create or replace grants.
The handoff recognizes a catalogue row whose server-authored `first_party`
source declares connection fields, and keeps the exact catalogue ID in its
request binding. The route regression
uses its own organisation, random catalogue ID and unique slug; it never
creates, changes or deletes the shared seeded Odoo entry.

## Google Analytics connection and calls

Google Analytics uses Google's OAuth authorization-code flow with PKCE,
`access_type=offline`, `prompt=consent` and the
`analytics.readonly` and `analytics.edit` scopes under `https://www.googleapis.com/auth/`. The authorization endpoint
is `https://accounts.google.com/o/oauth2/v2/auth` and the token endpoint is
`https://oauth2.googleapis.com/token`. These are conventional Google APIs, so
the MCP `resource` indicator is omitted. The existing encrypted OAuth store
persists and refreshes the person's token; it never becomes a shared default.
In Full mode a new authorization also asks for `analytics.manage.users` and `analytics.chatbot.read`.
Nessie records the scopes Google actually grants in the encrypted credential. Discovery and execution both
apply those scopes to the selected account. Google checks the person's role on the target property for
each call. A missing scope, a disabled API and a property access refusal have different recovery messages.

An operator must configure a Google Cloud **Web application** OAuth client and
enable both the Google Analytics Data API (`analyticsdata.googleapis.com`) and
Google Analytics Admin API (`analyticsadmin.googleapis.com`) in that client's
project. Configure its consent screen and publish or restrict it according to
Google's requirements for the intended users. A test-mode app can limit who
may sign in and the lifetime of its refresh token.

Register the exact callback shown by Nessie's setup flow. For the hosted
production API this is
`https://api.nessie.works/api/mcp/oauth/callback`; self-hosted instances use
their configured `NESSIE_API_PUBLIC_URL` with the same path.
The shared fixed-client resolver uses the **token endpoint's origin** as the
operator-client key:

```text
NESSIE_MCP_OAUTH_CLIENTS=[{"issuer":"https://oauth2.googleapis.com","clientId":"<Google web client ID>","clientSecret":"<Google web client secret>"}]
```

Keep this value in deployment secrets. The catalogue carries no client secret.
An instance's own encrypted OAuth app takes precedence over this operator
client; without either, the existing flow asks for an OAuth app. Existing
Google Workspace credentials are not implicitly reused. Enabling this
connector in code does not prove that a deployment's Google client, consent
screen or live account is configured.

| Operation | Google endpoint | Bound |
| --- | --- | --- |
| `accounts_list` | Admin API `accountSummaries.list` | 200 summaries; follow `nextPageToken` with `pageToken`; also the probe |
| `metadata_get` | Data API `properties.getMetadata` | One numeric property ID, including custom definitions |
| `report_run` | Data API `properties.runReport` | Up to nine dimensions and ten metrics, one date range, one optional dimension filter, one order, offset, at most 10,000 rows |
| `realtime_report_run` | Data API `properties.runRealtimeReport` | Same field/filter bounds, at most 10,000 rows, Google's realtime compatibility rules |

Report inputs use the API names returned by metadata, including custom names
such as `customEvent:campaign`. Results retain Google's `rowCount`, quota,
thresholding and other response metadata so an agent can assess incomplete
results. A report is a provider read even though Google uses HTTP POST.
Property access, dimension/metric compatibility and quotas remain Google's
authority. The Admin API also supports property creation, editing and trashing. Agents can list, read, create, update and delete key events and streams, and archive custom dimensions and metrics. New streams are web streams. Updates derive their field mask from the supplied changes. Reconnect a read-only grant to request edit access. Historical report rows remain read-only.

Full mode also exposes the published v1alpha and v1beta operations from the Analytics Data and Admin APIs,
including batch, pivot and funnel reports, compatibility checks and access bindings. Tool names identify
the API and version. Each operation uses its published resource paths, query fields and request schema.
Nessie asks for approval for changes and omits Measurement Protocol secret values from responses.
Regenerate the checked-in contracts with `python packages/mcp-manage/scripts/update-google-analytics.py`
and review the discovery revisions before shipping.

Reference: [Google web OAuth](https://developers.google.com/identity/protocols/oauth2/web-server),
[account summaries](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/accountSummaries/list),
[metadata](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/getMetadata),
[reports](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport),
[realtime reports](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runRealtimeReport).

## Stripe API

Open Apps → Stripe and add a restricted Stripe key. The native connector retains the
existing Stripe catalogue ID and address. An existing OAuth installation needs a restricted key. The probe calls
`GET /v1/account`. Give the key access to read the account and the resources needed.
The handler checks the resolved key before every request. A restricted live key
can only read. A restricted test key can also use approved writes. Unsupported
key types fail closed. Stripe checks its own resource permissions on each call.

The tools list and retrieve customers, products, prices, invoices, invoice items,
subscriptions, payment intents, refunds, charges and payouts. Sandbox writes can
manage customers and products, set prices, prepare, send, pay or void invoices,
create subscriptions or schedule their cancellation, confirm or capture payments
and issue refunds. Supply the same idempotency key and parameters when retrying
a Stripe write. The sender sets that header on POST and projects response fields
to omit client secrets and signed invoice links.

## Shared limits and verification

The sender permits one 30-second call with a 2 MiB streamed response budget.
It never follows redirects, reflects an upstream error body or logs a token.
HTTP 401 enters the existing rejected-credential reconnect path; HTTP 403
reports permission refusal without treating it as token revocation. HTTP 429
asks the caller to try later; there is no hidden retry loop. A timeout, invalid
JSON or oversized response is a bounded failure.
First-party probes preserve typed HTTP 401 as `MCP_INSTANCE_PROBE_AUTH_REJECTED`
rather than the generic unreachable/probe-failure code. The Odoo and Analytics
probe also preserve HTTP 403 as `MCP_INSTANCE_PROBE_ACCESS_DENIED`.

With `DATABASE_URL` exported for an isolated migrated database, run:

```sh
pnpm exec turbo run test:official-connectors --filter=@nessie/mcp-manage --filter=@nessie/api --concurrency=1
```

The task also forwards `NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION` and
`NESSIE_ENCRYPTION_KEY_RING` for the hosted test environment. Current wire
fixtures inject their synthetic secret store; these variables never supply
provider credentials.

This covers strict inputs, fixed operations and credential destinations,
private-address refusal, wire headers and bodies, pagination, custom Analytics
fields, response budgets, 401/403 recovery classification, manifest classes,
manifest trust, encrypted Odoo placement, conventional OAuth and external-form
handoff. The fixture uses synthetic credentials and mocked provider replies;
it does not establish live provider readiness.

Run the local headless doorway and masked-form journey with
`pnpm --filter @nessie/admin test:e2e:verified-connectors`. It uses the existing
app-connect-scope fixture preview entry and source aliases, checks desktop
(1280 px) and phone (390 px), and covers shelf routes, the shelf's store-driven
group of other apps Nessie made or reviewed, Odoo configuration,
validation/retry and Google popup recovery. `CONNECTOR_SCREENSHOTS` can name an
output directory outside the repository. Browser suites do not run in CI.
