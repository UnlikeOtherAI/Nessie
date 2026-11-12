# Xero — Nessie's first-party connector

Authoritative standard for the Xero connector. `AGENTS.md` carries the
one-line invariant and points here; **this file is the rule**. The design and
its reasons are [the finance agent plan](../plans/2026-10-05-finance-agent/xero-evidence-and-cfo.md)
(slice 4). Financial working rules follow [financial guidance](financial-guidance.md).
How a first-party connector sits among the others is described in
[MCP connectors](mcp-connectors.md) → "First-party connectors".

The named tools read books, create contacts, create/edit draft supplier bills
and attach files. Their common sender does not impose a blanket accounting
restriction. Broader operations use a capable tool and the connection's actual
provider permissions; this change adds no payment or approval tool.

## The shape

- **A catalogue app whose tools are Nessie's code.** One entry, seeded by
  `api/src/db/seed-connectors.ts` (`XERO_CATALOG_ID`, name `xero`) and listed
  by `seed-apps.ts` (slug `xero`, display name `Xero`, Finance, trust
  `nessie`): public, published, instance-wide, and **not** a managed product,
  so it connects through the App Store like any app — the rotation-safe
  secret store, `app_connect_request`, the accounts row, Check access and the
  rejected-credential card all apply unchanged.
- **The first-party transport.** The entry's `defaultTransportConfig` is
  `{ transport: 'first_party', provider: 'xero' }`. Nothing dials it: probe,
  capability discovery and dispatch branch on it, and every dialling path
  refuses it (`assertMcpTransportSafe` → `MCP_FIRST_PARTY_NOT_DIALLED`). Only
  the seed writes this arm; a person cannot author it on a catalogue entry or
  an instance, and a Xero connection takes no transport override.
- **Tools from a manifest, not a probe.** `packages/xero-connect`
  (`XERO_TOOL_DESCRIPTORS`) declares the ten tools in MCP shape, each with
  `_meta["works.nessie/effect"]` of `read` or `draft`. `testInstance` projects
  them through `projectMcpToolDescriptors`, as every connector's tools are, so
  each is granted per agent against a descriptor fingerprint and a changed
  descriptor must be granted again. A read tool says `readOnlyHint: true` and
  a draft tool `false`, so the class is part of the fingerprint.
- **First-party metadata.** The projection stores each tool's
  class on its registry row as `metadata.firstParty = { provider: 'xero',
  effect: 'read' | 'draft' }` (`firstPartyToolClassFromMetadata`), and marks
  every row `requiresExplicitGrant`. A connector is first-party when its
  catalogue entry's default transport parses as the first-party arm
  (`firstPartyProviderOf`); the worker admits a row as first-party only when
  both agree, and never exposes a first-party entry's row without its class.
- **Dispatch in-process.** `buildMcpToolset` admits Xero's rows exactly as any
  connector's — exposure, grant fingerprint, the credential chain, the
  fresh-grant recheck before every call — and swaps only the last step:
  `dispatchFirstPartyTool` (`worker/src/run/mcp-first-party.ts`) runs the
  handler with the resolved access token and the connection's organisation.
  Usage is recorded per call as for any connector.
- **The probe** resolves the credential as any probe does and calls
  `organisation_get`; on success the connection's tools are the manifest.
  Capability discovery reads the manifest without a call.

## Sign-in, scopes and the organisation

- The entry holds Xero's fixed endpoints —
  `https://login.xero.com/identity/connect/authorize` and
  `https://identity.xero.com/connect/token` — with `resourceIndicator: false`
  and `clientSource: 'operator_or_instance'`, and **no client**: an instance's
  own API app or the operator's client is resolved by the connect flow.
- **Current tool scopes:** `openid profile email offline_access
  accounting.invoices accounting.contacts accounting.attachments
  accounting.settings.read`. The seeded connector requests the scopes its
  current tools need. It does not request payment, bank transaction, journal,
  payroll or bank-feed scopes. This is the current connector capability set,
  not an immutable restriction on agent work through other capable tools.
- **The organisation a connection addresses** is stored on the connection:
  `McpServerInstance.transportConfig.tenant = { id, name }` (Xero's
  `tenantId` and `tenantName`), written only by `writeFirstPartyTenant`, which
  refuses any non-first-party instance, and read by `readFirstPartyTenant`.
  Every Accounting API call sends it as `xero-tenant-id`; a connection with
  none chosen answers so and sends nothing. `listXeroConnections` lists the
  organisations a sign-in authorised.

## One sender

`sendXeroRequest` (`packages/xero-connect/src/xero-client.ts`) is the only
function that calls `api.xero.com`. For every request it:

1. serialises the body and parses it back, so the gate sees exactly the bytes
   sent — no getter or `toJSON` can show it one thing and the wire another;
2. calls `assertXeroRequestAllowed(method, url, body)` for credential target
   and transport validity;
3. when the explicitly named draft-update handler requests it, reads that
   invoice first (`GET Invoices?IDs=`) to preserve that tool contract;
4. dials through `pinnedFetch`, which never follows a redirect, with
   `Authorization: Bearer`, `xero-tenant-id`, `Accept: application/json` (or `application/octet-stream` for attachment comparisons), and
   an `Idempotency-Key` when the caller gives one.

A 401 throws `XeroAuthError`, which the first-party dispatch rethrows as
`McpAuthError` with status 401 — the one failure `isRejectedMcpCredential`
reads — so dependent routines pause and the reconnect card is offered exactly
as for a remote connector. A 403 is not revocation and is reported as Xero
refusing access. A 429 comes back throttled with Xero's `Retry-After`; one of
two seconds or less is waited out once, longer goes back to the model. The
organisation's remaining calls (`X-MinLimit-Remaining`,
`X-DayLimit-Remaining`) are tracked through one tool call and an exhausted
limit stops the next request before it is sent. Any other failure is one
sentence built from Xero's own validation messages — never headers and never
a raw body.

## Transport validity

The common sender accepts Accounting API operations regardless of invoice
status, accounting effect or endpoint. It does not automatically read or
refuse a stored non-draft invoice. The named draft-create/update tools retain
their strict schemas and promised draft behavior; attachments may also be
uploaded to a non-draft invoice.

Credential destinations remain pinned to canonical `https://api.xero.com` on
its default port. Accounting requests require the selected tenant, and the
connections list is read without a tenant. Redirects, ambiguous paths and
unsafe filenames are rejected. JSON bodies must be objects; file uploads
must target an invoice attachment and contain 1 B to 10 MB. Provider limits,
401 recovery and schema checks remain in force. Authentication uses the
human connection flow; payment consent belongs to the agent guidance and
existing user-card flow rather than an accounting endpoint ban.

## The tools

Every input is a `.strict()` schema; unknown fields are rejected before
anything is sent. Named draft tools have no status or approval field: the builder
(`xero-bill-body.ts`) writes `Type: 'ACCPAY'` and `Status: 'DRAFT'` itself.

| Tool | Class | What it does |
| --- | --- | --- |
| `organisation_get` | read | Name, legal name, base currency, country, tax number, sales-tax basis and period, financial year end |
| `accounts_list` | read | Chart of accounts: code, name, type, class, default tax type; active unless asked |
| `tax_rates_list` | read | Tax types and effective rates, and whether each applies to expenses |
| `contacts_search` | read | By name (Xero's `searchTerm`) or exact tax number, 50 to a page |
| `bills_list` | read | Supplier bills by statuses, contact, date range or reference, newest first, 50 to a page |
| `bill_get` | read | One supplier bill with its lines, totals and files |
| `contact_create` | draft | A contact: name, tax number, email — nothing else |
| `bill_draft_create` | draft | One to twenty draft bills, results per bill by `sourceKey`; the reference is Xero's `InvoiceNumber`, which Xero shows as a bill's Reference |
| `bill_draft_update` | draft | The same fields on a bill whose stored state is a draft supplier bill; given lines replace all lines |
| `bill_attach` | draft | A stored file, by attachment id, onto a draft supplier bill |

- **One bill per purchase, once.** `bill_draft_create` sends its bills in
  `sourceKey` order and an `Idempotency-Key` derived from the organisation and
  the `sourceKey`s (`billIdempotencyKey`, a JSON array containing version, tenant and sorted keys), so a crash and a retry — or the
  same batch reordered — get Xero's first answer instead of a second bill.
- **A file goes from storage to Xero and nowhere else.** The worker supplies
  `bill_attach` a loader (`createRunAttachmentLoader`,
  `worker/src/run/first-party-attachments.ts`) that applies `attachment_read`'s
  access rule for the person the run acts for and refuses an oversized file
  from its row before reading it; the connector never reads storage, and the
  bytes never enter a model's context. A file already on the bill under the
  same name and bytes is reported, not uploaded again. Equal length is only a prefilter: the sender reads at most 10 MB of remote content, with its normal tenant, pinned origin and timeout. Different or unreadable content keeps the existing filename conflict; it never reports a successful deduplication.

## Idempotency version rollout

Bill creation now hashes a version-2 JSON tuple. The old newline encoding could
map one source key containing a newline to several bills. Never retry an
uncertain version-1 create under a version-2 key automatically: the old key
cannot identify which request won. Before rollout, let in-flight creates
finish and reconcile unresolved results against Xero by supplier, reference,
date and lines. Check unresolved legacy results before any new create after
rollout. Do not send the ambiguous old key as a fallback.

## Limits

- Xero allows 60 calls a minute and 5,000 a day per organisation (fewer on
  some plans); the tools honour its headers as above.
- An `Idempotency-Key` is kept by Xero for six minutes. A retry after that
  creates a second bill, which is why the CFO checks `bills_list` for the same
  supplier, reference and date first.
- One upload carries at most 10 MB: Xero accepts 25 MB per attachment but
  10 MB per request, and an upload's body is the file.
- The organisation is one per connection. On a shared connection each member
  signs in with their own token; a member whose Xero login cannot reach the
  connection's organisation is refused by Xero (HTTP 403).
- A draft update reads and then writes; its preflight is not an atomic lock.
  Provider validation remains authoritative if the invoice changes meanwhile.

## Where to look

| Concern | Code |
| --- | --- |
| Manifest, inputs, builder, tools | `packages/xero-connect/src/xero-manifest.ts`, `xero-inputs.ts`, `xero-bill-body.ts`, `xero-tools.ts`, `xero-read-tools.ts`, `xero-write-tools.ts`, `xero-attach-tool.ts` |
| The sender and transport validation | `packages/xero-connect/src/xero-client.ts`, `xero-request-policy.ts` |
| Provider table, projection, probe, tenant | `packages/mcp-manage/src/first-party-providers.ts`, `first-party-tenant.ts` |
| In-process dispatch and the file loader | `worker/src/run/mcp-first-party.ts`, `mcp-toolset.ts`, `first-party-attachments.ts` |
| Proof | `packages/xero-connect/test/xero-property.test.ts` (generated requests and tool inputs against the property), `xero-request-policy.test.ts` (transport and explicit draft contracts), `xero-tools.test.ts`; `packages/mcp-manage/test/first-party.test.ts`; `worker/src/run/mcp-first-party.test.ts`, `worker/test/xero-first-party-recovery.test.ts`; `api/test/seed-connectors.test.ts` |

The connection ladder resolves fixed OAuth endpoints with the instance's own
sealed client before the operator's issuer client. The instance stores only
`oauthClientRef` beside its chosen tenant; client material stays in the encrypted
connector store. The OAuth state pins the client and endpoint selected at start,
and Xero omits the resource indicator. Several authorised organisations leave
the card waiting for a selection from the server-recorded connection list.

App connection requests store server-authored resume state separately from their
message pointer. A waiting run parks through the shared card suspension core.
The API maintenance sweep recovers completion before suspension, grants only the
requesting agent through the explicit grant writer, and claims one continuation
in the same transaction as the shared run resume core. Expired requests end the
waiting run through the existing expiry core.

The durable request status `needs_client` records the missing OAuth app while
the run remains parked. Supplying an app advances that same request through the
connection ladder; it does not create a second continuation.
