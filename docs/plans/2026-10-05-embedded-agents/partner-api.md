# The partner API

Part of [Nessie Embedded](overview.md). Nessie has no server-to-server API
today: every route but the webhook-trigger intake and `/mcp` needs a human
session, there are no outbound webhooks, and no credential acts for an
organisation. This chapter designs the surface a partner's backend talks to.

## Principles

- **One family, versioned.** `/api/partner/v1/*`. Like every Nessie endpoint
  it lives under `/api/`.
- **The partner acts as the partner, a person acts as a person.** A call
  carrying only the secret key reaches the partner's own product data. A call
  that reads or changes anything inside a merchant's team also carries a
  member assertion and runs as that user through the same service functions
  the sidebar's routes call — the route-mirroring rule the Personal
  Assistant's tools follow.
- **Every write is idempotent.** An `Idempotency-Key` header, the convention
  the message route already honours.
- **Webhooks point; they do not carry.** A delivery names what happened and
  to which object. Content from inside a merchant's team is fetched as a
  member.
- **The contract is published.** The routes' zod contracts generate an
  OpenAPI document served at `/api/partner/v1/openapi.json` — the first
  specification of Nessie's own API — and a contract test keeps the two the
  same.

## Authentication

| Credential | Form | Where it lives | Proves |
|---|---|---|---|
| Secret key | `Authorization: Bearer nsk1_<env>_…` | The partner's server only | Which partner, which environment |
| Member assertion | `X-Nessie-Member-Assertion: <JWT>` | Minted per call by the partner's server | Which person at which merchant, for 60 seconds, once |
| Publishable key | `npk1_<env>_…` in the script tag | Public | Which partner the Bridge is loading for; grants nothing |
| Embedded session | `Authorization: Bearer <JWT>` | The sidebar frame's memory | A member, for ten minutes, on the allowlisted routes |

- A secret key is stored as a SHA-256 hash, shown once, and rotated with an
  overlap: two keys may be live while a partner deploys.
- The assertion's claims are in
  [tenancy-and-identity.md](tenancy-and-identity.md) → "The member
  assertion". Its `aud` is the exact URL of the route being called, so an
  assertion captured for one route is useless on another. It is verified
  against the keys the partner registered; `jti` is single use.
- `api/src/lib/global-auth-hook.ts` learns the secret key as a fourth
  credential kind, accepted only under `/api/partner/v1/` and answering
  `PARTNER_KEY_OUT_OF_SCOPE` anywhere else.
- In the test environment the secret key alone may mint a session for a
  named test member, so a first integration needs no signing code. Live
  refuses this.
- A partner may restrict its secret key to address ranges.

## Resources

| Method and path | Acts as | Does |
|---|---|---|
| `PUT /merchants/{ref}` | Partner + owner assertion on first creation | Create or update a merchant: display name, country, timezone, locale. Idempotent on `ref` |
| `GET /merchants`, `GET /merchants/{ref}` | Partner | Enrolment, state, hires, health |
| `POST /merchants/{ref}/suspend`, `/resume`, `/offboard` | Partner | Lifecycle |
| `PUT /merchants/{ref}/members/{sub}` | Partner | Add a member or change their role |
| `DELETE /merchants/{ref}/members/{sub}` | Partner | Remove a member; ends their sessions |
| `POST /sessions` | Partner + assertion | Mint an embedded session |
| `GET /listings` | Partner | The catalogue: listing, offer summary, access list and its hash per locale |
| `POST /merchants/{ref}/hires` | Member (owner or admin) | Hire, with a consent record |
| `GET /merchants/{ref}/hires`, `GET /hires/{id}` | Partner | State, revision, attention reason |
| `POST /hires/{id}/pause`, `/resume`, `/end`, `/confirm` | Member (owner or admin) | Lifecycle; `confirm` re-authorises or accepts a held revision |
| `PATCH /hires/{id}` | Member (owner or admin) | The merchant's overlay, within the locks |
| `PUT /merchants/{ref}/policy` | Partner | The partner's layer for one merchant |
| `POST /hires/{id}/conversations` | Member | Start a conversation with the employee |
| `POST /conversations/{id}/messages` | Member | Say something; attachments by upload id |
| `GET /conversations/{id}/messages` | Member | Read |
| `POST /uploads` | Member | One file; returns an id |
| `POST /hires/{id}/tasks` | Member | Assign a task with a brief and context |
| `GET /tasks/{id}` | Member | State and result |
| `POST /approvals/{id}/resolve` | Member | Approve or decline, as that person |
| `POST /events` | Partner | Tell hired agents something happened |
| `PUT /merchants/{ref}/connections/{key}/credential` | Partner | Provision this merchant's credential for a connection |
| `GET`, `PUT`, `DELETE /webhook-endpoints` | Partner | Manage delivery endpoints |
| `GET /webhook-deliveries`, `POST …/{id}/replay` | Partner | Inspect and replay |
| `GET /billing/statement` | Partner + billing-manager assertion | The UOA-authored partner statement |

What is absent is as deliberate as what is present: no route creates or
edits an offer (authoring is the Console's), none reads a merchant's content
without a member, and none grants a tool.

## Minting a session

```http
POST /api/partner/v1/sessions
Authorization: Bearer nsk1_live_…
X-Nessie-Member-Assertion: eyJhbGciOiJFUzI1NiIsImtpZCI6…

{ "create_merchant_if_missing": true,
  "merchant": { "name": "Okafor's Kitchen", "country": "GB",
                "timezone": "Europe/London" } }
```

```json
{ "session_token": "eyJ…", "expires_at": "2026-10-05T10:14:00Z",
  "merchant": { "ref": "m_10422", "state": "active" },
  "member":   { "role": "owner" } }
```

The partner's page passes `session_token` to the Bridge. The merchant block
is used only when the merchant does not exist and the assertion's role is
`owner`; otherwise it is ignored, never merged.

## Hiring without the sidebar

A tier 2 partner renders its own hire screen from `GET /listings`, which
returns the access list as structured data with its hash in each supported
locale. It then posts:

```json
{ "listing": "lst_bookkeeper",
  "consent": { "access_hash": "sha256:9d1c…", "locale": "en-GB",
               "shown_at": "2026-10-05T10:02:11Z" },
  "overlay": { "routines": { "nightly-close": { "time": "23:00" } } } }
```

The member assertion on the call names who consented. The hash must be the
current one for the listing's pinned revision; a stale or missing hash is
refused with `CONSENT_HASH_MISMATCH`. The partner is contractually required
to have shown the list it was given; the hash is what makes it checkable
which list that was.

## Conversations and tasks, headless

A message posted as a member is an ordinary user message in an ordinary
thread; the agent's reply is an ordinary run. The partner learns of the
reply from `message.created` and reads it with `GET
/conversations/{id}/messages` as a member. A partner that wants token-by-
token streaming in its own interface mints an embedded session and opens the
thread's stream from the browser, exactly as the sidebar does.

A **task** is the same thing with a shape: a title, a brief, optional
context — an order id, a date range, a deep link into the partner's product
— and a requester. It opens a work thread, runs, and ends in
`task.completed`, `task.needs_input` or `task.failed`. It is how a partner
puts a button in its own product ("Reconcile this day") without composing a
chat message.

## Events in

`POST /events` tells hired agents that something happened in the partner's
system.

```json
{ "id": "evt_8841", "type": "day_closed", "merchant": "m_10422",
  "occurred_at": "2026-10-04T22:58:03Z",
  "data": { "business_date": "2026-10-04", "register": "front" } }
```

- **Types are declared.** A connection's manifest lists its event types with
  a payload schema ([api-connections.md](api-connections.md) → "Events").
  An undeclared type or a payload that fails its schema is refused.
- **They reuse internal events.** A partner event is an open event named
  `partner.<partner key>.<type>`, published into the merchant's organisation
  by the partner API — a second authenticated publisher beside the
  organisation-admin `POST /api/events`. Delivery, the dedupe key (the
  event's `id`), one indexed read and per-subject wake limits are the
  catalogue's own (`docs/standards/internal-events.md`).
- **The payload is data.** It reaches the model framed as untrusted content
  from the partner's system, and the wake is confined to the tools the
  routine's offer names.
- **The answer is 202** with the dedupe verdict. What the agent did arrives
  as webhooks.

## Webhooks out

Outbound webhooks are new. They are built as a delivery subsystem that
follows the horizontal-scaling standard from the first line: deliveries are
rows, claimed by workers, with no module-scope state, and every dial goes
through `safeFetch` because the endpoint is an operator-supplied address
(`docs/standards/egress.md`).

**Catalogue.**

| Event | Means |
|---|---|
| `merchant.created`, `merchant.suspended`, `merchant.offboarded` | Enrolment changed |
| `hire.created`, `hire.updated`, `hire.paused`, `hire.resumed`, `hire.ended` | Lifecycle |
| `hire.needs_attention`, `hire.consent_required` | A person at the merchant must act; carries the reason |
| `task.created`, `task.needs_input`, `task.completed`, `task.failed` | Work |
| `message.created` | The employee said something in a conversation |
| `approval.requested`, `approval.resolved` | A decision is waiting or was made |
| `work.waiting_for_page` | A task is parked until a member opens a named page |
| `connection.needs_attention`, `connection.recovered` | The partner's system connection |
| `entitlement.changed` | UOA's answer about a hire's funding changed |

**Envelope.**

```json
{ "id": "whd_01J9…", "type": "task.completed", "created": "2026-10-05T10:05:44Z",
  "environment": "live", "merchant": "m_10422", "sequence": 418,
  "data": { "task": "tsk_771", "hire": "hir_204", "conversation": "cnv_93" } }
```

- **Pointers, not content.** No message text, file name, document or task
  title is in a delivery. The partner reads those as a member. This keeps
  conversation content off the partner's servers unless a member-scoped read
  put it there, and it is the content-free pointer rule the connected-mail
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

## Errors

One shape, the admin API's: a typed `code`, a message for a developer, and
details. Codes a partner will meet:

| Code | Status | Means |
|---|---|---|
| `PARTNER_KEY_INVALID`, `PARTNER_SUSPENDED` | 401, 403 | The key |
| `MEMBER_ASSERTION_INVALID` | 401 | Signature, audience, expiry, replay or an unregistered origin; `details.check` names which |
| `MEMBER_NOT_AUTHORIZED` | 403 | UOA's role for this person does not allow it |
| `MERCHANT_NOT_FOUND`, `MERCHANT_SUSPENDED` | 404, 409 | Enrolment |
| `CONSENT_HASH_MISMATCH` | 409 | The list shown is not the current one |
| `HIRE_NOT_FUNDED` | 402 | UOA refused; `details` carries UOA's customer-facing reason |
| `CONNECTION_REQUIRED` | 409 | A required connection is missing or unreviewed |
| `EVENT_TYPE_UNDECLARED`, `EVENT_PAYLOAD_INVALID` | 422 | Events |
| `IDENTITY_UNAVAILABLE`, `SERVICE_ACCESS_UNAVAILABLE` | 503 | UOA could not be reached; retry |

A 503 from an upstream authority is never turned into a refusal, and a
refusal is never turned into a retryable error — the distinction
`SERVICE_ACCESS_UNAVAILABLE` and `SERVICE_ACCESS_DENIED` already draw.

## Limits

Buckets in the existing Postgres `RateLimiter`, per partner and environment,
overridable per partner: session mints, writes, events, reads. The limiter
fails open by design; the partner API keeps that, because a limiter outage
that locked every merchant out of its sidebar would be the larger failure.
Agent cost is not limited here — it is limited by credit budgets
([billing-and-metering.md](billing-and-metering.md)).

## Environments

| | Test | Live |
|---|---|---|
| Keys | `nsk1_test_`, `npk1_test_` | `nsk1_live_`, `npk1_live_` |
| Merchants | Their own rows; never visible in live | — |
| Money | A UOA test tariff; nothing is charged | UOA's real plans |
| Connections | The partner's own approval is enough | Reviewed by Nessie staff |
| Sidebar | A "Test" banner | — |
| Models and tools | Real | Real |

Test data can be reset from the Console. A test merchant is a real UOA
organisation flagged as test, so that nothing in the path is simulated
except payment.

## SDKs

- **`@nessie/embed`** — the Bridge's loader types and a thin wrapper for
  `Nessie.init`, `open`, `close`, `on`.
- **`@nessie/partner`** — for Node: signing a member assertion, minting a
  session, verifying a webhook signature, typed calls generated from the
  OpenAPI document.

Every package in the repository is private today. Publishing these two is a
decision listed in [delivery.md](delivery.md); until it is made, the
documented HTTP surface is the product and the packages are a convenience.

## What a partner's own agent does

A partner that runs its own AI may want it to talk to a hired agent. That is
a message posted as a member, like any other. The `/mcp` server is not
widened for it: its scopes exclude chat, runs and agents on purpose, and
publishing through it "is an approval, never a scope"
(`docs/standards/paired-agents.md`).
