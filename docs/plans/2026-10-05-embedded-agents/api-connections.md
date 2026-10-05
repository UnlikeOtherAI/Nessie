# API connections — a system that has an API

Part of [Nessie Embedded](overview.md). "If they have an API, it needs to
self-discover how to work with the API." This chapter designs that: what
discovery reads, how an API becomes tools an agent can hold, who checks the
result, how each merchant's calls stay that merchant's, and what happens
when the API changes.

## What exists

In Nessie:

- **Everything after "there is a list of tools".** `ToolRegistryEntry` rows
  with review states, drift re-review, `requiresExplicitGrant`, grants bound
  to a descriptor fingerprint, the `tool_catalog` brief → open → load path
  for large tool sets, per-instance credentials and health
  (`@nessie/mcp-manage`, `docs/standards/mcp-connectors.md`).
- **Half of an HTTP tool path.** `ToolRegistryTransport.http`,
  `HttpTransportRegistryConfigSchema { transport: 'http', endpointId }`
  (`packages/schemas/src/tools.ts`), and `runHttpTool` with bearer and
  API-key header injection (`worker/src/run/tool-http.ts`). The agent loop
  dispatches only `mcp` specs, so an `http` row is never executed, and
  nothing stores an endpoint behind `endpointId`.
- **Safe dialling.** `safeFetch` and `pinnedFetch` resolve once, pin the
  socket, re-check each hop and block private ranges
  (`docs/standards/egress.md`).
- **A design that was never built.** `docs/external-tool-integration.md` §3
  describes a custom API connector builder with OpenAPI import; its status
  line says it is aspirational.

In a sibling repository, working and tested:

- **A connector designer.** `posimulator.com/API/src/virtual-shops/designer/`
  ingests OpenAPI (`ingest/openapi.js`), Postman 2.1 (`ingest/postman.js`)
  and documentation pages (`ingest/docs.js`), probes well-known
  specification paths (`ingest/probe.js`), detects the auth scheme, and runs
  a plan → draft → validate → dry-run → revise loop (`plan.js`, `draft.js`,
  `revise.js`, `runner.js`) with a budget of three revisions per slice,
  twenty-five model calls and ten minutes. Its ingesters are pure functions
  with an injected fetcher. It maps an API onto a fixed vocabulary of
  outbound events, not onto agent tools, and it has no GraphQL ingester.

## The shortest path: the partner already speaks MCP

A partner with a remote MCP server, or with OAuth protected-resource
metadata in front of its API, connects through the existing App Store path:
a catalogue entry, a probe, OAuth with PKCE, projected tools, explicit
grants. Nothing in this chapter is needed. The Console's Connections → New
asks for a URL first and tries MCP discovery (`discoverMcpEndpoint`) before
anything else.

## The connection

```
ApiConnection
  id, partnerId, key, name
  hosts[]             the only hosts any operation may dial
  status              draft | in_review | approved | needs_attention

ApiConnectionRevision                    immutable once approved
  id, connectionId, number
  manifest            operations, auth, events (below)
  manifestHash
  status              draft | approved_test | approved_live | superseded
  approvedByUserId, approvedAt, approvedHash
```

**One catalogue.** The connection is also one `McpCatalogEntry` row — a new
protocol value, `rest`, beside `http`, `sse` and `ws` — so that instances,
credentials, health and locking remain the only instance machinery. The
standard says the store "is a second face on `McpCatalogEntry`, never a
second catalogue"; an API connection honours that at the cost of a model
name that now says `Mcp` about something that is not MCP. A `rest` entry's
"probe" reads its approved revision instead of calling `tools/list`.

**Whose row it is needs a rule the catalogue does not have.** Every catalogue
read is floored by `catalogTenancyWhere`: an entry is visible when it
belongs to the caller's organisation or to the instance (`organizationId:
null`). A row owned by the partner's organisation could never be
instantiated by a merchant's; an ordinary instance-wide row would appear in
every customer's App Store. So a partner's connection is a *managed*
instance-wide entry, like the first-party integration rows: hidden from the
store, and instantiable only by the hire service, only for an organisation
linked to that partner through `EmbedTenant`.

**One instance per merchant.** When a merchant hires an offer that needs the
connection, stamping creates a team-scoped, managed `McpServerInstance` with
`requiresExplicitToolGrant` set and that merchant's credential. Generic
lifecycle routes refuse it, as they refuse other managed instances.

## Discovery

### What it reads

| Source | How it arrives | What it yields |
|---|---|---|
| OpenAPI 3.x, Swagger 2 | A URL or an upload | Paths, parameters, schemas, security schemes |
| Postman 2.1 collection | An upload | Requests, example bodies, auth |
| GraphQL | An endpoint (introspection) or an SDL upload | Queries and mutations with their types |
| Documentation | URLs of pages | Endpoints and examples extracted from prose and cURL |
| A browser network capture (HAR) | An upload made by the partner's own engineer | The JSON calls the partner's own web product makes — often the only API a "no API" product has |
| Nothing | A base URL | Probing: the well-known specification paths, OAuth metadata, a GraphQL endpoint |

Every fetch goes through `safeFetch`, follows no redirect to another host,
and classifies a 401 or 403 as "needs credentials" — the behaviour of the
MCP endpoint discovery it sits beside. GraphQL introspection sends the
preflight header some servers require; the notes captured for one real POS
(`PianoPOSSimulator/Docs/piano/graphql-methods.md`) are the starting
fixture.

A capture is the partner's to give. It is uploaded by partner staff from
their own session in a demonstration account, is scanned for secrets at
ingress (`packages/schemas/src/secret-scan.ts`) so that cookies and tokens
are dropped before anything is stored, and is used to draft operations,
never replayed.

### The pipeline

```
 sources ─► ingest ─► endpoint catalogue ─► detect auth ─► plan ─► draft
                                                                     │
        approve ◄─ review ◄─ present ◄─ revise (≤3) ◄─ test ◄─ validate
```

| Stage | Who | Does |
|---|---|---|
| Ingest | Code | Each source becomes entries in one normalised endpoint catalogue |
| Detect auth | Code, then the agent | Reads security schemes; proposes one of the modes below |
| Plan | The discovery agent | Decides which endpoints become operations, groups them, names them, and — as important — which are left out: administration, credential management, bulk deletion, anything the offers have no use for |
| Draft | The discovery agent | Writes each operation: a description for a model, an input schema, an output projection, a proposed class and capability |
| Validate | Code | Schema validity, unique names, hosts within the connection's list, no secret in the manifest, every operation classed |
| Test | Code | Calls reads with the partner's test credential; compares the response with the declared shape; records the shape, never the values |
| Revise | The discovery agent | Up to three attempts per failing operation |
| Present | The discovery agent | A review screen with confidence and evidence per operation |
| Review | A person | Reads, corrects, approves |

The endpoint catalogue keeps the shape the designer already uses, so the
ingesters port unchanged: method, path, operation id, summary, tags,
security, parameters, body schema, responses.

The split between agent and code is the repository's rule, not a
preference: what an endpoint *means* is judged by a model; whether a
manifest is *valid* and a response *matches* is checked by code. Nothing
decides what an endpoint is for by matching words in its name.

### The discovery agent

A system blueprint, `connection-designer`, in the pattern of the Agent
Designer: reachable only from Console → Connections, in a conversation
beside the review screen, acting with the live partner staff member's
authority, in the partner's own organisation. Its tools exist for it alone:

`api_source_ingest`, `api_source_probe`, `api_catalogue_read`,
`api_operation_draft`, `api_operation_test`, `api_connection_present`.

A partner engineer can talk to it — "skip everything under /admin", "refunds
are a kind of order here", "this endpoint is deprecated" — and those answers
shape the plan. A discovery run is a run: budgeted, metered, audited, and
stoppable. It works against a demonstration account's credential held as a
secret reference, never against a merchant.

### The rule for writes

A read is tested. A write is called only when the partner has declared an
environment to be a sandbox and supplied a credential for it. Without a
sandbox, a write operation is drafted from the specification alone, marked
*untested* in review, and stays switched off in `live` until either a
sandbox test or a Nessie reviewer's explicit acceptance. Discovery never
tries a write to find out what it does (D14).

## The manifest

An operation is data. No code is generated and none runs.

```json
{
  "name": "list_orders",
  "group": "Sales",
  "description": "Orders for a business day or a date range, newest first…",
  "class": "read",
  "capability": "sales:read",
  "request": {
    "method": "GET", "path": "/v1/orders",
    "query": { "from": "{{input.from}}", "to": "{{input.to}}",
               "cursor": "{{page.cursor}}" }
  },
  "input": { "type": "object", "required": ["from", "to"],
             "properties": { "from": { "type": "string", "format": "date" },
                             "to":   { "type": "string", "format": "date" } } },
  "pagination": { "style": "cursor", "next": "$.next_cursor", "maxPages": 5 },
  "output": { "select": "$.orders[*]",
              "fields": ["id", "total", "tax", "paid_at", "status"],
              "maxItems": 200 },
  "evidence": { "source": "openapi", "operationId": "listOrders",
                "tested": "2026-10-04", "confidence": "high" }
}
```

- **Templates are substitutions, not expressions.** `{{input.*}}` from the
  model's validated arguments, `{{page.*}}` from the pagination loop,
  `{{merchant.ref}}` from the run — bound by the dispatcher and never
  accepted from the model.
- **A substitution cannot change which endpoint is called.** A value placed
  in a path is one percent-encoded segment and is refused if it is empty,
  is `.` or `..`, or holds a separator or a control character; a value in a
  query is one encoded parameter; a value in a header may not hold a line
  break. Every input that reaches a path carries a pattern, and validation
  refuses an operation whose path input has none. The final URL is checked
  against the operation's own method, host and path shape before it is
  dialled.
- **One request per operation**, plus its pagination. Composing two calls is
  the model's job; a step language would be a second place for behaviour to
  hide.
- **A GraphQL operation is a fixed document** with variables from the input.
  The model never writes a query.
- **`output` is a projection.** It keeps a result inside the model's budget
  and, as importantly, keeps fields the offers do not need — a customer's
  phone number on an order — out of the run altogether.
- **`evidence` is why a reviewer can trust a row**: where it came from,
  whether it was tested, and how sure the agent is.

The manifest also declares the auth mode, the hosts, per-connection limits,
and the event types the partner will post
([partner-api.md](partner-api.md) → "Events in").

## Classes and capabilities

**Class** — `read`, `write` or `destructive` — is proposed by the agent from
the specification and confirmed by the reviewer. At run time it is read from
the approved manifest and from nowhere else: not from the method alone
(`POST /search` is a read), and never from the operation's name, which the
categories standard forbids. An operation with no class does not validate.
The class decides the default ask: reads are free, writes follow the offer's
policy, destructive operations always ask and are switched off unless a
reviewer turns one on.

**Capability** is a tag from a small vocabulary the publisher keeps —
`sales:read`, `payments:read`, `refunds:read`, `expenses:read`,
`expenses:write`, `expense-category:write`, `products:read`,
`inventory:read`, `documents:read` and so on. Offers name the capabilities
they need; a connection page shows, per listed offer, which needs are met.
This is what lets one Bookkeeper offer run against many partners, and lets
the same need be met by an API operation at one partner and a page flow at
another.

## From manifest to tools

An approved revision is projected into registry rows by the rules MCP tools
follow, with the differences a managed, centrally reviewed product
justifies:

| Aspect | MCP remote tool today | API operation |
|---|---|---|
| Row | `handlerKind: 'mcp'`, `transport: 'mcp'` | `handlerKind: 'http'`, `transport: 'http'`, `endpointId` = revision + operation |
| Name | `mcp_<allocated>` | `api_<connection>_<operation>` through the same allocator |
| Initial status in a shared scope | `pending_review` | `active` — the review happened once, on the revision, by people who could judge it |
| Grant | Explicit where the instance requires it; fingerprint-bound | Always explicit; fingerprint-bound; written at hire from the consent |
| A changed descriptor | Back to `pending_review`; grant invalid | A new revision; a rollout re-pins grants for operations that kept name and class, and holds for consent if access grew |
| Discovery by the model | `tool_catalog` | The connection is its own `tool_catalog` capability; its groups are the manifest's |

The worker's agent loop gains the `http` dispatch it lacks. `runHttpTool`
is extended with the substitution, the pagination loop, the projection and
the auth modes; every dial is pinned and limited to the connection's hosts,
the way `sourceFetch` limits a board source to its adapter's `allowedHosts`.
`apps` is an effectful category, so a write is claimed in the tool-effect
ledger before it is dispatched, and its idempotency key — where the API
accepts one — is derived from the tool call, so a retried dispatch cannot
write twice.

## Whose data: credentials per merchant

| Mode | What is stored | Isolation between merchants | Use when |
|---|---|---|---|
| **Signed calls** | Nothing per merchant | The partner enforces it from a claim Nessie signs | The partner can verify a JWT |
| **Partner-provisioned** | One secret reference per merchant, pushed by the partner's backend | The credential itself is scoped to the merchant | The partner issues per-merchant keys or tokens |
| **OAuth** | Tokens per member | The partner's own consent | The partner has an OAuth server |
| **Merchant key** | One secret reference, typed by a member into a card's secret block | The credential itself | Nothing else is possible |

**Signed calls** is the recommended mode and is the contract Nessie already
uses towards DeepCRM, turned around. Each request carries the partner's app
key for Nessie and a short-lived JWT signed by Nessie, verifiable at
Nessie's JWKS:

| Claim | Meaning |
|---|---|
| `iss`, `aud` | Nessie; this partner's API — a token for one partner is refused by another |
| `connection` | Which connection |
| `merchant` | The partner's own id for the merchant |
| `actor` | An opaque, stable id for the Nessie user the run acts for |
| `hire`, `agent`, `run`, `tool_call` | Provenance |
| `operation`, `args_sha256` | Which operation, bound to these exact arguments |
| `exp`, `jti` | At most five minutes; single use |

The partner authorises the call for that merchant, with its own rules. No
per-merchant secret exists to leak or to be swapped, and a partner's audit
log can say which employee, for which merchant, did what.

**The mode that is refused by default** is one partner-wide credential with
the merchant chosen by an argument. If a partner's API offers nothing else,
the merchant parameter of every operation is marked server-bound —
substituted from the tenant, absent from the model's input schema — the
reviewer must confirm that no operation escapes that scoping, and `live`
needs a Nessie reviewer's explicit sign-off. The review screen says "weak
isolation" in those words.

A rejected credential follows the existing recovery rule: the failure is
recorded, dependent routines pause, one recovery card appears where the work
was happening, and the partner hears `connection.needs_attention`. For the
partner-provisioned mode the remedy is the partner's — the Console's
merchant page has Re-send — not the member's.

## At run time

- **Egress.** Pinned, host-limited, no cross-host redirect.
- **Size and time.** A response cap and a timeout per operation; the
  projection applied before anything reaches the model.
- **Framing.** A result is presented as output of the partner's system —
  data, never instructions — the framing local programs' output gets.
- **Secrets.** The scanner redacts credentials from arguments and results.
- **Rate.** A per-connection concurrency and rate ceiling from the manifest;
  a 429 honours `Retry-After` within the run's budget and otherwise returns
  a typed "busy" result the agent can report.
- **Approval.** By class and the offer's policy; a parked write shows the
  operation's title and its arguments rendered as fields, not as JSON.
- **Disclosure.** Each read stamps the connection's team scope; under the
  OAuth mode, where the answer depends on who asked, it stamps that person.
  The stamp is added in the change that adds the read.

## When the API changes

- **Re-reading.** A sweep re-fetches each specification source every six
  hours and on demand, claimed like every periodic job; an unchanged hash
  touches a timestamp and nothing else — the DeepCRM sync's shape. A partner
  can call a refresh from its own deploy pipeline.
- **Additive change.** New endpoints become a draft revision with the
  discovery agent's proposals, waiting in the Console. Nothing changes for
  any merchant.
- **Breaking change.** An operation whose path vanished, or whose request
  gained a required field, is marked *suspect*: it stays in the approved
  revision, calls are refused with a typed result, and the connection goes
  to `needs_attention`.
- **Observed breakage.** A rising rate of shape mismatches or 4xx answers on
  one operation marks it suspect without waiting for the specification.
- **One alert per transition**, to the partner's owners and to Reviews, with
  the operation, the change and the offers it affects — the
  capability-health standard. Recovery is an approved revision, never an
  automatic heal.

## Events

The manifest's `events` and `tasks` sections declare the types the partner
will post, each with a payload schema, a wake limit per merchant and one
sentence a routine author can read. They are the declarations partner
events and tasks are checked against
([partner-api.md](partner-api.md) → "Events in"). A
partner whose product already emits webhooks in its own format can register
a mapping — signature scheme, type field, a projection per type — so its
existing webhooks become declared events without new code on its side. The
mapping is data in the manifest and is reviewed like an operation.

## What is ported, what is written

| From `posimulator.com/API/src/virtual-shops/designer` | Becomes |
|---|---|
| `ingest/openapi.js`, `ingest/postman.js`, `ingest/docs.js`, `ingest/probe.js` | A new workspace package, `@nessie/api-discovery`, in TypeScript, the fetcher injected and backed by `safeFetch` |
| The endpoint catalogue shape | The same |
| `plan.js`, `draft.js`, `revise.js` loop and budget | The discovery agent's instructions and its tools; the model routed through Ledger like every run |
| Auth kinds and the auth runner (login, refresh, rotation) | The auth modes above; refresh through the existing OAuth and secret machinery |
| The fixed event vocabulary and recipe engine | Not ported; the target is agent tools |

Written new: the GraphQL and capture ingesters, the planner's target (tools
with classes, capabilities and projections), the manifest schema, the
`http` dispatch, signed calls.

## Not in scope

- **Generated code.** No plugin, no sandboxed runner. If an API cannot be
  described as requests, it is a page connection or a partner-written MCP
  server.
- **Private networks.** `safeFetch` blocks them and there is no executor at
  a partner. A relay is a later design.
- **SOAP and file exchanges.** Common in accounting; later, as further
  ingesters and one further transport.
- **Learning an API by trying things in production.** See the rule for
  writes.
