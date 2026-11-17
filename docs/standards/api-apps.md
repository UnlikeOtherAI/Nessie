# API apps

An API app is a catalogue app for a service with a REST API and no usable MCP
server. Nessie runs its tools in-process from a reviewed definition in this
repository. Code review is what makes an API app first-party, so a definition
never arrives through the catalogue feed. The programme and the list of
services are in [the supported-apps plan](../plans/2026-11-17-supported-apps/overview.md).

Shipped: Brave Search (`brave-search`) and Discord (`discord`). Neither has
been called with a real account; both were checked against a local stand-in
server and the vendors' documented requests.

## The definition

One module per service in `packages/api-apps/src/definitions/`, listed in
`packages/api-apps/src/index.ts`. `ApiAppDefinitionSchema`
(`packages/api-apps/src/definition.ts`) is closed:

- identity and listing: `slug`, a fixed `catalogId`, `name`, `vendor`,
  `website`, `documentation`, Apps `categories`, and the store copy;
- `auth`: `api_key` (a header name and a value prefix, such as Discord's
  `Authorization: Bot <token>`) or `bearer`;
- `baseUrl`: an HTTPS origin and optional path prefix, with no credentials,
  query, fragment or trailing slash;
- `headers`: fixed headers the vendor requires (Discord's `User-Agent`); none
  may replace the credential header or `Host`;
- `operations`: name, title, description, effect, method, a path template and
  an input whose every property says where it goes (`path`, `query` or
  `body`). A `{placeholder}` is a whole path segment bound to a required path
  input, a path input appears in the template, and `GET` and `DELETE` carry no
  body. Property types are a closed set: `string` (with a length limit and
  optional pattern or enum), `integer` (with a range) and `boolean`;
- `check`: the read operation and arguments the connection check calls.

The package parses every definition when it loads, so a definition that fails
the schema fails the package's tests and its build
(`scripts/verify-definitions.mjs`). The call schema and the advertised JSON
Schema are both derived from the same input (`operationInputSchema`,
`operationJsonSchema`). Operation names, titles and descriptions are read by a
model: they say what the operation returns or does and what each argument
means, and nothing else.

## Transport and registry

The transport stays `first_party`: `{ transport: 'first_party', provider:
'api', definition: '<slug>' }`. Only Nessie's seed writes it; every existing
refusal of the arm applies (`docs/standards/mcp-connectors.md`). The one
reader is `firstPartySourceOf` (`packages/mcp-manage/src/first-party-providers.ts`):
`api` names a definition that ships, and no other provider names one. A
first-party row whose transport no shipped code serves is never exposed.

The registry's `api` provider serves any definition: its descriptors are the
operations, a call runs the executor, and the probe calls the definition's
`check`. The stored class on each registry row is `{ provider: 'api',
definition, effect }`, projected with the explicit-grant marker like every
first-party tool.

## The executor

`packages/mcp-manage/src/providers/api-app.ts`, through the shared sender
`readProviderJson` (`providers/first-party-http.ts`):

- arguments are parsed with the operation's strict schema first;
- the address is the definition's base plus its path template, each value
  encoded with `encodeURIComponent` as one segment. `.`, `..` and an empty
  value are refused, and a built address whose origin or path differs from
  the template's is refused before anything is sent;
- `pinnedFetch`, no redirect, 30 seconds, 2 MiB;
- the credential is placed as the definition says, last, so no fixed header
  displaces it;
- 401 becomes `McpAuthError`, so the reconnect card and routine pause apply;
  403 and 429 stay typed answers and are not read as a revoked sign-in.

The worker dispatches an API app row like any first-party row
(`worker/src/run/mcp-first-party.ts`), inside `buildMcpToolset`, so usage
recording, the fresh grant check before each call and `recordMcpDisclosure`
are unchanged.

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

## Seed and listing

`api/src/db/seed-connectors.ts` writes each definition's catalogue row (name,
label, vendor, documentation, `api_key` or `bearer` sign-in, the `api`
transport) and `api/src/db/seed-apps.ts` its Apps listing (categories, copy,
`trustLevel: 'nessie'`, `contentOrigin: 'nessie'`), both from the definition.
On Apps the apps appear in **Public store** as made by Nessie and under
**Verified by Nessie › More apps Nessie made or reviewed**, which lists every
app Nessie made or reviewed that has no Integrations card
(docs/standards/app-store.md), and connect with the generic key panel.

## Verification

- `@nessie/api-apps` `test`: the definition contract.
- `@nessie/mcp-manage` `test:official-connectors`: the executor against a
  local stand-in server and the registry projection.
- `@nessie/worker` `test:unit`: `mcp-api-app.test.ts` (usage, disclosure,
  fresh grant) and `execute/api-app-write-approval.test.ts` (the approval rule).
- `@nessie/api` `test:official-connectors` with `DATABASE_URL`: the seeds and
  `api-apps-store-postgres.test.ts` (the rows in `listStoreApps`).

## Not built yet

Connection fields (a customer's own address, such as a Freshdesk subdomain),
OAuth sign-in for API apps, the remaining definitions, built-in rows, and the
removal of the unfinished tool-bundle HTTP path (`packages/connectors`,
`worker/src/run/tool-http.ts`, `planToolDispatch`).
