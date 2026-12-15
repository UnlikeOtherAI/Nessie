# API apps

An API app is a catalogue app for a service with a REST API and no usable MCP
server. Nessie runs its tools in-process from a reviewed definition in this
repository. Code review is what makes an API app first-party, so a definition
never arrives through the catalogue feed. The programme and the list of
services are in [the supported-apps plan](../plans/2026-11-17-supported-apps/overview.md).

Shipped: Brave Search (`brave-search`), Discord (`discord`), Freshdesk
(`freshdesk`), Zendesk (`zendesk`), Telegram (`telegram`), WordPress.com
(`wordpress`), WooCommerce (`woocommerce`), Shopify (`shopify`), Square
(`square`), QuickBooks Online (`quickbooks-online`), Mailchimp (`mailchimp`),
Vercel (`vercel`), BambooHR (`bamboohr`), LinkedIn (`linkedin`), Twilio
(`twilio`), WhatsApp Business (`whatsapp-business`) and Google Ads
(`google-ads`). None has been called with a real account; each was checked against a local stand-in
server and the vendor's documented requests. What each one reads and writes is
in [services.md](../plans/2026-11-17-supported-apps/services.md#api-apps-as-built).

## The definition

One JSON file per service in Nessie's app manifest,
`packages/nessie-apps/apps/<slug>.json` (see "Manifest and listing" below).
`ApiAppDefinitionSchema` (`packages/api-apps/src/definition.ts`) is closed, and
the manifest loader parses every file with it:

- identity and listing: `slug`, a fixed `catalogId`, `name`, `vendor`,
  `website`, `documentation`, Apps `categories`, and the store copy;
- `auth` (`packages/api-apps/src/auth.ts`), one of:
  - `api_key`: a header name and a value prefix, such as Discord's
    `Authorization: Bot <token>`;
  - `bearer`: `Authorization: Bearer <token>`;
  - `basic`: `Authorization: Basic`, with exactly one half (`username` or
    `password`) the stored credential and the other either fixed by the
    definition, as Freshdesk's API key with the password `X`, or a required
    `username`, `account_email` or `account_id` connection field, as
    WooCommerce's WordPress user name or Twilio's Account SID. `removeSpaces: true` on the credential half drops spaces a
    vendor prints only for reading (WordPress application passwords); a user
    name holding a colon is refused before anything is sent;
  - `path_token`: the credential is the first path segment after the base,
    written `/<segmentPrefix><credential>`, as Telegram's `/bot<token>/<method>`;
  - `oauth2`: authorization and token addresses, scopes,
    `clientSource: 'operator_or_instance'` and optional fixed
    `authorizationParams` (see OAuth sign-in). A definition never holds a
    client id or secret; the schema refuses both;
- `connectionFields`: what a person enters besides the credential when the
  service lives at their own address (see Connection fields below);
- `baseUrl`: an HTTPS origin and optional path prefix, with no credentials,
  query, fragment or trailing slash. Its host may name connection fields, as
  `https://{subdomain}.freshdesk.com/api/v2`;
- `headers`: fixed headers the vendor requires (Discord's `User-Agent`); none
  may replace the credential header or `Host`;
- `fieldHeaders`: headers whose value is a connection field, sent only when
  the person entered one (Google Ads' `login-customer-id`). The field's kind
  must be a header kind, and no field header may replace the credential, the
  host or a fixed header;
- `operations`: name, title, description, effect, method, a path template and
  an input whose every property says where it goes (`path`, `query` or
  `body`). A `{placeholder}` is a whole path segment bound to a required path
  input, a path input appears in the template, and `GET` and `DELETE` carry no
  body. A body property may name a dot path (`ticket.comment.body`, or
  QuickBooks' `CustomerRef.value`: segments may use the vendor's capitals); no
  two body properties may land on the same place or inside each other. A query
  property may name the vendor's parameter with `param` (Vercel's `teamId`),
  since input names are lower snake case. Property types are a closed set:
  `string` (with a length limit and optional pattern or enum), `integer` and
  `number` (each with a range), `boolean` and, in the body only, `array` of
  strings, integers or numbers, or of flat objects (see Listed objects). The
  call schema is strict, so a caller cannot add a key the definition did not
  declare. A placeholder that no input binds names a required connection
  field whose kind fills a whole path segment (WhatsApp's
  `/{phoneNumberId}/messages`), filled from the sealed values, so no caller
  can name another number or account; a name that is both an input and a
  field is refused. `bodyFormat: 'form'` sends the body as
  `application/x-www-form-urlencoded` for a vendor that reads nothing else
  (Twilio); a form body holds only top-level scalars;
- `fixed` on an operation: values the definition always sends and no caller
  can change (see Fixed values);
- `check`: the read operation and arguments the connection check calls.

The package parses every definition when it loads, so a definition that fails
the schema fails the package's tests and its build
(`scripts/verify-definitions.mjs`). The call schema and the advertised JSON
Schema are both derived from the same input (`operationInputSchema`,
`operationJsonSchema`). Operation names, titles and descriptions are read by a
model: they say what the operation returns or does and what each argument
means, and nothing else.

### Fixed values

An operation's `fixed.query` holds query parameters and `fixed.body` holds
body values by dot path, each a scalar or a list of at most 20 scalars.
Discord's `message_send` fixes `allowed_mentions.parse: []`, so a message never
notifies a user, a role, `@everyone` or `@here`, whatever the bot may do;
WordPress.com fixes `status: 'draft'` on a new post; QuickBooks fixes
`minorversion: 75`; Vercel fixes `follow: 0` so a build log never streams;
LinkedIn fixes its post's distribution. A GraphQL API is one endpoint that runs
any document, so Shopify fixes each operation's whole query or mutation and its
inputs are only `variables.*`: a read cannot become a mutation.

The schema refuses a fixed value that shares a place with an input or lies
inside or around one, a fixed query parameter an input also sends, and a fixed
body on `GET` or `DELETE`. Fixed values are not advertised and not in the call
schema, so an argument that names one is refused, and the executor places them
after the inputs.

### Listed objects

An `array` in the body may hold objects: `items: { type: 'object',
properties, fixed }`. Each field is a scalar or boolean with its own optional
dot path inside the object, and `fixed` adds values to every element
(QuickBooks' `DetailType: 'SalesItemLineDetail'`, Square's `request_type:
'BALANCE'`). A field may also be one more list, of scalars or of flat objects
with their own fixed values: a WhatsApp template's components, each holding
its parameters with `type: 'text'` fixed. Nesting stops there, two levels
down. Fields and fixed values may not collide at either level, and every
element schema is strict, so an element cannot carry an undeclared key.

## Transport and registry

The transport stays `first_party`: `{ transport: 'first_party', provider:
'api', definition: '<slug>', app: <definition> }`. Only the deploy-time
manifest sync writes it; every existing refusal of the arm applies
(`docs/standards/mcp-connectors.md`). The one reader is `firstPartySourceOf`
(`packages/mcp-manage/src/first-party-providers.ts`): `api` carries a
definition of the slug it names that parses, and no other provider carries
either. A first-party row whose transport carries no such definition is never
exposed.

The registry's `api` provider serves any definition: its descriptors are the
operations, a call runs the executor, and the probe calls the definition's
`check`. The stored class on each registry row is `{ provider: 'api',
definition, effect }`, projected with the explicit-grant marker like every
first-party tool.

## The executor

`packages/mcp-manage/src/providers/api-app.ts`, through the shared sender
`readProviderJson` (`providers/first-party-http.ts`):

- arguments are parsed with the operation's strict schema first;
- for an app with connection fields, the credential arrives as its sealed
  envelope; the values are checked again and fill the base, and an envelope
  that does not fit the fields sends nothing and asks for a reconnect;
- the address is the base plus its path template, each value encoded with
  `encodeURIComponent` as one segment. `.`, `..` and an empty value are
  refused, and a built address whose origin or path differs from the
  template's is refused before anything is sent;
- body values are placed at their dot paths;
- `pinnedFetch`, no redirect, 30 seconds, 2 MiB, with DNS resolved and pinned
  again on every call;
- the credential is placed as the definition says, last, so no fixed header
  displaces it. A `path_token` credential is encoded as one segment; a colon,
  a legal path character that Telegram's tokens contain, stays as written. An
  address that carries a credential exists only inside the call: no tool
  result, error, log line, usage row or run record contains it, and the
  sender's answers never quote the address;
- 401 becomes `McpAuthError`, so the reconnect card and routine pause apply;
  403 and 429 stay typed answers and are not read as a revoked sign-in;
- a successful answer with an empty body (LinkedIn's `201` for a new post) is
  a success whose output is `null`, so an agent does not retry a write that
  happened.

The worker dispatches an API app row like any first-party row
(`worker/src/run/mcp-first-party.ts`), inside `buildMcpToolset`, so usage
recording, the fresh grant check before each call and `recordMcpDisclosure`
are unchanged.

## Connection fields

A field is a key, a kind, a pattern and an example value
(`ConnectionFieldSchema`, `packages/schemas/src/connection-fields.ts`). The
kinds are a closed vocabulary: `subdomain`, `host`, `store_domain`,
`server_url`, `account_email`, `database`, `username`, `company_id`,
`mcp_url`, `server_name`, `database_name`, `schema_name`, `account_id`,
`phone_number_id` and `manager_account_id`. The kind decides what a value may
look like before the pattern applies, where it may stand (a subdomain as the
whole first host label before at least two literal labels, a host or store
domain as the whole host, a server address as the whole origin, an MCP address
as the whole address, a company id, an account id, a phone number id or a
server, database or schema name as one whole path segment of an address or of
an operation's path, a manager account id only as a field header's value
written without the hyphens a vendor shows; an email, a database or a user
name nowhere), and the words the admin shows: labels, help and refusals come from
`apps:fields.<kind>` in every admin language, never from a definition. An
address may name only declared, required address fields, each where its kind
belongs. A `company_id` is letters, digits, `_` and `-` only, so it never
leaves its segment, and the three names also allow `.` and `$` but never a
leading dot; QuickBooks Online's base is
`https://quickbooks.api.intuit.com/v3/company/{companyId}`, because Intuit
sends the company (realm) id to the sign-in redirect and not in the token
response. A `username` keeps its case and refuses a colon or a control
character, since it is the user half of a Basic credential.

Odoo's server and database are fields of the same kind (`ODOO_CONNECTION_FIELDS`,
an address of `{baseUrl}`), so one mechanism serves every app
(`packages/mcp-manage/src/connection-fields.ts`):

- `admitConnectionFields` validates each submitted value, refuses an
  undeclared key, fills every address, and checks each with `assertMcpUrlSafe`
  before anything is stored. A refusal is `CONNECTION_FIELDS_INVALID` with the
  field and the reason (`required`, `invalid`, `unknown`, `unreachable`),
  never the value;
- the values are sealed with the credential in one encrypted envelope,
  `{ ...values, apiKey }`: the shape Odoo has always stored, so existing Odoo
  credentials open unchanged. Every placement (a person's own connection, a
  shared default, a person's override on a shared connection) holds its own
  envelope, and a key submitted without its fields is refused, so one
  person's credential is never sent to another person's destination;
- the API route (`POST /api/v1/integrations/mcp/instances/:id/secret`), the chat card's key
  form (`POST /api/v1/integrations/agent-app-connection-requests/:id/secret`) and the
  connection-card handoff all carry `connectionFields`.

The admin renders the declared fields with one component,
`ConnectionFieldInputs`, in the Apps key dialog and the chat connection card.
`AppSummaryRecord.connectionFields` and the card's candidates carry the
declarations; absent means none.

## OAuth sign-in

An `oauth2` API app uses the shared connector flow. Its catalogue row holds
the definition's addresses, which may be templates. `startOAuth` fills them
from the attempt's `connectionFields` (from the Apps dialog's or the card's
fields), else from the fields the person's own OAuth client was made for,
else, on a reconnect, from the current credential's envelope
(`oauth-connection-destination.ts`). It checks the filled addresses, keeps
the values in the state record and the callback seals them with the token
bundle; the vault returns that bundle as the same envelope, and a refresh
keeps the values.

A definition may fix authorization parameters a vendor needs on every
sign-in: Google Ads fixes `access_type=offline` and `prompt=consent`, without
which Google issues no refresh token and the connection would lapse with its
one-hour access token. `startOAuth` reads them from the reviewed definition,
never from the stored row (`fixedAuthorizationParams`,
`oauth-connection-destination.ts`), and sets them after its own parameters. A
query left on a stored address cannot drop or change them: an app with
connection fields refuses a filled sign-in address that carries any query, and
otherwise the definition's values replace a stored one. The schema
refuses a fixed parameter named like one the flow sets (`OAUTH_FLOW_PARAMETERS`:
`response_type`, `client_id`, `redirect_uri`, `state`, `scope`,
`code_challenge`, `code_challenge_method`, `resource`, `nonce`), so neither can
replace the other, and an agent never supplies either.

The operator client for a templated app is keyed by the token address's
template origin, so one entry in `NESSIE_MCP_OAUTH_CLIENTS`, such as
`{"issuer":"https://{subdomain}.zendesk.com",…}`, serves every account of a
vendor that issues one global client. Without one, the chat card asks for the
person's own OAuth client, and so does the Apps connect dialog, with the same
form (`AppOwnClientForm`) and the same writer (`storeOwnOAuthClient`,
[MCP connectors](mcp-connectors.md) → "A person's own sign-in client"); that
client is sealed with the fields of the account it was made in, and is used
only for that account.

## Effects and approval

Operations are `read`, `draft` or `write`. Only an API app operation may be
`write`; Xero, Odoo and Google Analytics refuse it at projection
(`firstPartyToolClass`) and on a stored row (`firstPartyToolClassFromMetadata`).

A call to an operation whose stored effect is `write` always asks the person
for approval through the existing tool-approval request, whatever the agent's
policy or review mode says (`worker/src/run/execute/tool-standing-consent.ts`).
The toolset marks such an entry `firstPartyWrite` from the row's stored class;
the rule reads that structural fact and never the tool's name or the
request's words. An explicit policy denial still denies. A nested call that
cannot suspend is refused. Once the person approves, the continuation carries
the verified approval and the call runs once.

## Manifest and listing

Each definition is one file in Nessie's app manifest,
`packages/nessie-apps/apps/<slug>.json`, as `{ catalogId, slug, kind: "api",
definition }`, where `definition` is exactly this schema's input
(docs/standards/app-store.md → "Nessie's apps"). The deploy-time sync
(`pnpm --filter @nessie/api sync:apps`, `syncNessieApps`) writes its catalogue
row: name (the slug), label, vendor, documentation, sign-in, the Apps listing
(categories, copy, `trustLevel: 'nessie'`, `contentOrigin: 'nessie'`,
`nessieAppKind: 'api'`) and the `api` transport, which carries the parsed
definition itself (`{ transport: 'first_party', provider: 'api', definition:
<slug>, app: <definition> }`). The provider reads the definition from that row
(`firstPartySourceOf`), so no request reads the manifest files. Only the sync
writes a first-party transport (`assertUserAuthoredMcpTransportSafe`), which
keeps "first-party" a fact about reviewed files.

The catalogue's sign-in vocabulary has no credential-in-the-address method, so
a `path_token` app is a `bearer` row. A public catalogue row may already hold
an app's name (an older curated connector called `square`, say); the sync then
creates the app's row under `nessie-<slug>` and leaves the other row alone.
Only an `api_key` row may hold a shared key (`isValidatedMcpApiKeyAuth`), so
Freshdesk (`basic`) and Telegram keys are personal: on a shared connection each
person adds their own. On Apps the apps appear in **Public store** as made by
Nessie and under **Verified by Nessie › Every app Nessie supports**, and
connect with the generic key panel or, for Zendesk, the sign-in.

## Verification

- `@nessie/api-apps` `test`: the definition contract and the extensions and
  their refusals (`engine-extensions.test.ts`).
- `@nessie/nessie-apps` `test`: every shipped definition's sign-in, fields,
  fixed values and effects (`api-definitions.test.ts`); Twilio, WhatsApp
  Business and Google Ads with fixed authorization parameters, form bodies,
  fields in paths and headers and two-level lists
  (`messaging-ads-definitions.test.ts`); with the manifest's own rules.
- `@nessie/schemas` `test`: `connection-fields.test.ts` (the field contract,
  address templates).
- `@nessie/mcp-manage` `test:official-connectors`: the executor against a
  local stand-in server and the registry projection; the new sign-in methods,
  templated bases and nested bodies (`api-app-connections.test.ts`); one read
  and one write of each third-tranche app (`api-app-services.test.ts`); listed
  objects, a Basic half from a field, a company id segment and an empty
  success (`api-app-engine-extensions.test.ts`); the
  credential never leaving the address (`api-app-credential-leak.test.ts`);
  field admission and one person's credential with another's destination
  (`connection-fields.test.ts`); OAuth start, callback and refresh against
  stand-in servers (`api-app-oauth.test.ts`); Twilio's form writes and Basic
  sign-in, WhatsApp's field paths and template body, Google Ads' manager
  header and the fixed authorization parameters a stored address cannot
  replace (`api-app-messaging-ads.test.ts`).
- `@nessie/worker` `test:unit`: `mcp-api-app.test.ts` (usage, disclosure,
  fresh grant, the write marker on every new app, Twilio's and WhatsApp's
  writes included, no token in a usage row) and
  `execute/api-app-write-approval.test.ts` (the approval rule).
- `@nessie/admin` headless `test:e2e:verified-connectors`: the connection
  fields in the Apps key dialog and the chat card, WooCommerce's user name and
  QuickBooks Online's company id, and the refusal of a bad value.
- `@nessie/api` `test:official-connectors` with `DATABASE_URL`:
  `api-apps-store-postgres.test.ts` (the synced rows in `listStoreApps`).

## Google Ads: no developer token

Google sunset Google Ads developer tokens on 9 September 2026: a token "is
optional and ignored by the API servers", and Google will reject one in a
future major version
(https://developers.google.com/google-ads/api/docs/api-policy/developer-token).
So the app sends none and needs no operator secret beyond the Google OAuth
client (a `NESSIE_MCP_OAUTH_CLIENTS` entry for `https://oauth2.googleapis.com`,
or the person's own client from the chat card). API access now belongs to that
client's Google Cloud project, which starts at Test access (test accounts
only); reaching production accounts needs Explorer access or above, applied
for on the project's Google Ads API page
(https://developers.google.com/google-ads/api/docs/api-policy/access-levels).
The project's OAuth consent screen must list the `adwords` scope.

## Not built yet

Choosing a resource after sign-in for an API app (as Xero chooses an
organisation) and the removal of the unfinished tool-bundle HTTP path
(`packages/connectors`, `worker/src/run/tool-http.ts`, `planToolDispatch`).
