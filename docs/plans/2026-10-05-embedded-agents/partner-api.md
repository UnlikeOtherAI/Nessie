# The partner API

Part of [Nessie Embedded](overview.md). Nessie has no server-to-server API
today: every route but the webhook-trigger intake and `/mcp` needs a human
session, there are no outbound webhooks, and no credential acts for an
organisation. This chapter designs the surface a partner's backend talks to.

It is small on purpose. Merchants have their own Nessie accounts and sign in
themselves, so the API never has to stand in for a person.

## Principles

- **One family, versioned.** `/api/partner/v1/*`. Like every Nessie endpoint
  it lives under `/api/`.
- **The partner acts as the partner and as nobody else.** A call can reach
  the partner's own product data: its merchants' links, the state of their
  hires, its connection, its webhooks. No call reads or changes anything
  inside a merchant's team, and none acts for a person (D12).
- **Configuration is the Console's.** Origins, keys, webhook endpoints,
  listings, connections and unlinking are changed by a signed-in partner
  admin, not by API. The API carries the traffic of a running integration.
- **Every write is idempotent.** An `Idempotency-Key` header, the convention
  the message route already honours.
- **Webhooks point; they do not carry.** A delivery names what happened and
  to which object. Nothing from inside a merchant's team is in one.
- **The contract is published.** The routes' zod contracts generate an
  OpenAPI document served at `/api/partner/v1/openapi.json` — the first
  specification of Nessie's own API — and a contract test keeps the two the
  same.

## Authentication

| Credential | Form | Where it lives | Proves |
|---|---|---|---|
| Secret key | `Authorization: Bearer nsk1_<env>_…` | The partner's server only | Which partner, which environment |
| Publishable key | `npk1_<env>_…` in the script tag | Public | Which partner the Bridge is loading for; grants nothing |

- A secret key is stored as a SHA-256 hash, shown once, and rotated with an
  overlap: two keys may be live while a partner deploys.
- `api/src/lib/global-auth-hook.ts` learns the secret key as a fourth
  credential kind, accepted only under `/api/partner/v1/` and answering
  `PARTNER_KEY_OUT_OF_SCOPE` anywhere else.
- A partner may restrict its secret key to address ranges, and should.
- There is no credential here for a person. A member's session is their own
  sign-in, in the sidebar frame
  ([tenancy-and-identity.md](tenancy-and-identity.md) → "Signing in inside
  the frame").

What a leaked secret key can do is bounded by what the API can do, and is
listed honestly in [security-and-compliance.md](security-and-compliance.md):
post events and tasks (confined and limited), confirm a pending link,
replace a merchant's credential for the partner's own system. It cannot
read a merchant's content or decide anything.

## Resources

| Method and path | Does |
|---|---|
| `PUT /merchants/{ref}` | Declare a merchant: its name and its owner's email (kept only as a digest). Idempotent on `ref`. Declaring does not create a Nessie account |
| `GET /merchants`, `GET /merchants/{ref}` | Declared or linked, state, hires, health |
| `POST /merchants/{ref}/links/{linkId}/confirm` | Confirm that a pending link request belongs to this merchant |
| `POST /merchants/{ref}/suspend`, `/resume` | Pause and resume the partner's side: its listings, events and connection for this merchant. The merchant's account is untouched |
| `PUT /merchants/{ref}/policy` | The partner's layer for one merchant: switch tools off, tighten approvals, hold rollouts |
| `GET /listings` | The catalogue as merchants see it |
| `GET /merchants/{ref}/hires`, `GET /hires/{id}` | State, listing, revision, attention reason — never content |
| `POST /events` | Tell hired agents something happened |
| `POST /hires/{id}/tasks` | Ask an employee to do a piece of work |
| `GET /tasks/{id}` | State: queued, working, waiting on a person, done, failed. Not the result |
| `PUT /merchants/{ref}/connections/{key}/credential` | Provision this merchant's credential for the partner's own system |
| `DELETE /merchants/{ref}/connections/{key}/credential` | Remove it |
| `GET /webhook-deliveries`, `POST …/{id}/replay` | Inspect and replay |

What is absent is as deliberate as what is present: no route creates a
Nessie account, adds a member, mints a session, reads a message, sends one,
hires, approves, ends a hire, or returns a bill.

## Declaring and linking a merchant

```http
PUT /api/partner/v1/merchants/m_10422
Authorization: Bearer nsk1_live_…

{ "name": "Okafor's Kitchen", "owner_email": "dana@okafors.example",
  "country": "GB", "timezone": "Europe/London" }
```

```json
{ "ref": "m_10422", "state": "declared" }
```

A declaration is what lets the owner link by signing in: when UOA has
verified that mailbox and the sidebar is opened on a page naming
`m_10422`, the link is offered
([tenancy-and-identity.md](tenancy-and-identity.md) → "Linking"). The
address is reduced to a keyed digest on receipt and cleared at link.

A partner that does not declare owners confirms links live instead: its
page receives a link id from the Bridge (`Nessie.on('link', …)`), passes it
to its own backend with its own session, and the backend calls
`POST /merchants/{ref}/links/{linkId}/confirm`. A link id expires in ten
minutes and confirms once.

Both end in `merchant.linked`.

## Events in

`POST /events` tells hired agents that something happened in the partner's
system.

```json
{ "id": "evt_8841", "type": "day_closed", "merchant": "m_10422",
  "occurred_at": "2026-10-04T22:58:03Z",
  "data": { "business_date": "2026-10-04", "register": "front" } }
```

**This is a new event source, not a reuse of either existing one.** Nessie
has two (`docs/standards/internal-events.md`): *open* events, published by
an organisation admin with no trust level, no wake limit and no
confinement; and *catalogue* events, defined in code, whose untrusted wakes
are confined so tightly that no connector toolset is built at all. Neither
fits. As an open event a partner's payload would be unconfined and
unlimited; as an untrusted catalogue event a `day_closed` run could not call
the partner API it was woken to use. And a key-only publisher has no
merchant-team actor, which the open route requires.

A **partner event** is therefore its own kind (D23):

- **Declared.** A connection's manifest lists its event types with a
  payload schema ([api-connections.md](api-connections.md) → "Events").
  An undeclared type, or a payload that fails its schema, is refused.
- **Named** `<connection key>.<type>` inside the partner's own namespace.
  An offer's routine names the type; the connection it is bound to supplies
  the rest.
- **Deduplicated** on the partner's `id`, one delivery per routine.
- **Limited.** Each `(merchant, type)` has a wake limit per hour and per
  day, set in the manifest and capped by the programme.
- **Fired as the hire's captured origin** — the member who hired — never as
  the partner and never as nobody
  ([tenancy-and-identity.md](tenancy-and-identity.md) → "Unattended work").
- **Confined to the routine's declared tools.** The run is built with the
  tools that routine names in the reviewed offer — typically the
  connection's read operations, the agent's documents and a report — and
  nothing else the hire holds. Writes follow the approval policy as always.
- **The payload is data.** It reaches the model framed as untrusted content
  from the partner's system.

The answer is 202 with the dedupe verdict. What the agent did arrives as
webhooks. The internal-events standard gains this third kind in the change
that builds it.

## Tasks

A task is how a partner puts a button in its own product — "Reconcile this
day" — without a person typing a chat message.

```json
{ "type": "reconcile_day", "context": { "business_date": "2026-10-04" } }
```

- A task has a **type the offer declares**, with a schema for its context,
  exactly as an event does. A partner cannot send free instructions: the
  instruction is the offer's own text for that type, and the context is
  data. Free text from a backend would be a way to tell someone's employee
  what to do without being that someone.
- It runs **as the hire's captured origin**, confined to the tools the
  offer names for that task type, and limited per merchant like an event.
- It opens a work thread in the merchant's team. The partner sees its state
  and hears `task.completed`, `task.needs_input` or `task.failed`; the
  result is the member's to read, in the sidebar. `Nessie.open({ task })`
  opens the sidebar on it.

A task a person starts with their own words is just a message in the
sidebar.

## Webhooks out

Outbound webhooks are new. They are built as a delivery subsystem that
follows the horizontal-scaling standard from the first line: deliveries are
rows, claimed by workers, with no module-scope state, and every dial goes
through `safeFetch` because the endpoint is an operator-supplied address
(`docs/standards/egress.md`). Endpoints are registered in the Console.

**Catalogue.**

| Event | Means |
|---|---|
| `merchant.link_requested`, `merchant.linked`, `merchant.unlinked` | The link |
| `hire.created`, `hire.updated`, `hire.paused`, `hire.resumed`, `hire.ended` | Lifecycle |
| `hire.needs_attention` | A person at the merchant must act; carries the reason code |
| `task.created`, `task.needs_input`, `task.completed`, `task.failed` | Work the partner asked for |
| `attention.changed` | The number of things waiting for someone at this merchant changed |
| `work.waiting_for_page` | A task is parked until a member opens a named page |
| `connection.needs_attention`, `connection.recovered`, `connection.credential_changed` | The partner's system connection |

There is no `message.created` and no `approval.requested`. What the partner
needs is to know that *something waits for somebody*, so that it can put a
badge on its own launcher or send its own notification — that is
`attention.changed`, with a count and nothing else.

**Envelope.**

```json
{ "id": "whd_01J9…", "type": "task.completed", "created": "2026-10-05T10:05:44Z",
  "environment": "live", "merchant": "m_10422", "sequence": 418,
  "data": { "task": "tsk_771", "hire": "hir_204" } }
```

- **Pointers, not content.** No message text, file name, document or task
  title is in a delivery — the content-free pointer rule the connected-mail
  chat review already follows.
- **Signed.** `X-Nessie-Signature: t=<unix>,v1=<hex>` where `v1` is
  HMAC-SHA256 over `t.body` with the endpoint's secret. The timestamp bounds
  replay.
- **Verified before use.** A new endpoint must echo a challenge.
- **Retried.** Exponential backoff for 24 hours, then the delivery is failed
  and stays replayable. An endpoint that fails continuously is marked
  `needs_attention` with one alert to the partner's owners; it is not
  silently disabled and not silently healed.
- **Ordered per merchant by `sequence`, delivered at least once.** A
  consumer dedupes on `id` and orders on `sequence`.

Webhooks are optional. A tier 0 integration has none.

## Errors

One shape, the admin API's: a typed `code`, a message for a developer, and
details. Codes a partner will meet:

| Code | Status | Means |
|---|---|---|
| `PARTNER_KEY_INVALID`, `PARTNER_SUSPENDED` | 401, 403 | The key |
| `MERCHANT_NOT_FOUND`, `MERCHANT_NOT_LINKED`, `MERCHANT_SUSPENDED` | 404, 409 | The link |
| `LINK_NOT_PENDING` | 409 | The link id expired, was used, or is for another partner |
| `HIRE_NOT_ACTIVE` | 409 | Paused, ended or needing attention; `details.reason` |
| `EVENT_TYPE_UNDECLARED`, `TASK_TYPE_UNDECLARED`, `PAYLOAD_INVALID` | 422 | Events and tasks |
| `WAKE_LIMIT_REACHED` | 429 | This merchant's limit for this type |
| `CONNECTION_REQUIRED` | 409 | The connection is missing or unreviewed |

## Limits

Buckets in the existing Postgres `RateLimiter`, per partner and environment,
overridable per partner: writes, events, tasks, reads. The limiter fails
open by design; the partner API keeps that, because a limiter outage that
stopped every merchant's events would be the larger failure. Agent cost is
not limited here — it is limited by credit budgets on the merchant's own
account ([billing-and-metering.md](billing-and-metering.md)), and events and
tasks have their own wake limits.

## Environments

| | Test | Live |
|---|---|---|
| Keys | `nsk1_test_`, `npk1_test_` | `nsk1_live_`, `npk1_live_` |
| Merchants | Test links to test accounts; never visible in live | — |
| Money | Test accounts sit on a UOA test tariff; nothing is charged; a monthly ceiling per partner | The merchant's own account |
| Connections | The partner's own approval is enough | Approved by Nessie before live |
| Sidebar | A "Test" banner | — |
| Models and tools | Real | Real |

A test account is a real UOA organisation flagged as test, so that nothing
in the path is simulated except payment. Test data can be reset from the
Console.

## SDKs

- **`@nessie/embed`** — the Bridge's loader types and a thin wrapper for
  `Nessie.init`, `open`, `close`, `on`.
- **`@nessie/partner`** — for Node: verifying a webhook signature and typed
  calls generated from the OpenAPI document.

Every package in the repository is private today. Publishing these two is a
decision listed in [delivery.md](delivery.md); until it is made, the
documented HTTP surface is the product and the packages are a convenience.

## Later: a partner's own interface

A partner that wants to draw the conversation itself — in a mobile app, on a
till — needs to act for a person, and this API cannot. The honest route is
the one every delegated integration takes: a member grants the partner's
application access to their own Nessie account, scoped and revocable, the
way a paired agent is approved today. Even then decisions stay on Nessie's
origin (D19). It is not in the first phases; nothing here forecloses it.

The `/mcp` server is not widened for partners: its scopes exclude chat, runs
and agents on purpose, and publishing through it "is an approval, never a
scope" (`docs/standards/paired-agents.md`).
