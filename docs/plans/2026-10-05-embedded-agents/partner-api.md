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
| Assertion | `X-Nessie-Assertion: <JWT>` | Minted per call by the partner's server, signed with its signing key | A member at a merchant, or an operator on the partner's staff — for 60 seconds, once, for one route |
| Publishable key | `npk1_<env>_…` in the script tag | Public | Which partner the Bridge is loading for; grants nothing |
| Session code | Opaque, one use | Crosses the partner's page once | Nothing by itself — it is redeemable only by the frame key it was minted for |
| Embedded session | `Authorization: Bearer <JWT>` plus a proof of possession per request | The sidebar frame's memory | A member, for ten minutes, on the allowlisted routes |
| Decision key | A signature over the decision | The frame origin's storage, non-exportable | That the decision was made in a Nessie frame in a browser this member enrolled |

- A secret key is stored as a SHA-256 hash, shown once, and rotated with an
  overlap: two keys may be live while a partner deploys.
- **The secret key alone only reads the partner's own data and posts
  events.** Every call that changes something also carries an assertion —
  a member's when it acts for a person, an operator's otherwise — so the
  two secrets a partner holds must both leak before anything can be
  changed.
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
  refuses this. Test tenants run real models at Nessie's cost, so each
  partner's test environment has a monthly spend ceiling, enforced as a
  credit budget, and a limit on test merchants.
- A partner may restrict its secret key to address ranges.

## Resources

| Method and path | Acts as | Does |
|---|---|---|
| `PUT /merchants/{ref}` | Operator, naming an owner | Create or update a merchant: display name, country, timezone, locale. Creation always names an owner. Idempotent on `ref` |
| `GET /merchants`, `GET /merchants/{ref}` | Partner (key only) | Enrolment, state, hires, health |
| `POST /merchants/{ref}/suspend`, `/resume`, `/offboard` | Operator | Lifecycle; offboarding has a cooling-off period before UOA's deletion starts |
| `PUT /merchants/{ref}/members/{sub}` | Operator | Ask UOA to add a member or change their role |
| `DELETE /merchants/{ref}/members/{sub}` | Operator | Ask UOA to remove a member; ends their sessions |
| `POST /sessions` | Member | Mint a session code for a frame key |
| `GET /listings` | Partner (key only) | The catalogue: listing, offer summary, access list and its hash per locale |
| `POST /merchants/{ref}/hires` | Member (owner or admin) | Start a hire; returns a `decision_url` where consent is given |
| `GET /merchants/{ref}/hires`, `GET /hires/{id}` | Partner | State, revision, attention reason |
| `POST /hires/{id}/pause`, `/resume` | Member (owner or admin) | Lifecycle |
| `POST /hires/{id}/end`, `/confirm` | Member (owner or admin) | Returns a `decision_url`; `confirm` re-authorises or accepts a held revision |
| `PATCH /hires/{id}` | Member (owner or admin) | The merchant's overlay, within the locks |
| `PUT /merchants/{ref}/policy` | Operator | The partner's layer for one merchant |
| `POST /hires/{id}/conversations` | Member | Start a conversation with the employee |
| `POST /conversations/{id}/messages` | Member | Say something; attachments by upload id |
| `GET /conversations/{id}/messages` | Member | Read |
| `POST /uploads` | Member | One file; returns an id |
| `POST /hires/{id}/tasks` | Member | Assign a task with a brief and context |
| `GET /tasks/{id}` | Member | State and result |
| `GET /approvals/{id}` | Member | What is being asked, and its `decision_url` |
| `POST /approvals/{id}/decline` | Member | Decline. Declining is always safe |
| `POST /events` | Partner (key only) | Tell hired agents something happened |
| `PUT /merchants/{ref}/connections/{key}/credential` | Operator | Provision this merchant's credential for a connection |
| `GET`, `PUT`, `DELETE /webhook-endpoints` | Operator | Manage delivery endpoints |
| `GET /webhook-deliveries`, `POST …/{id}/replay` | Partner (key only); replay needs an operator | Inspect and replay |

What is absent is as deliberate as what is present: no route creates or
edits an offer (authoring is the Console's), none reads a merchant's content
without a member, none grants a tool, none approves, and none returns a
bill — the partner's statement is a customer-billing surface that needs a
signed-in billing manager, so it is the Console's
([billing-and-metering.md](billing-and-metering.md) → "What each party
sees").

## Minting a session

```http
POST /api/partner/v1/sessions
Authorization: Bearer nsk1_live_…
X-Nessie-Assertion: eyJhbGciOiJFUzI1NiIsImtpZCI6…

{ "frame_key": "sha256:Zk3…" }
```

```json
{ "session_code": "nsc_…", "expires_in": 60,
  "merchant": { "ref": "m_10422", "state": "active" },
  "member":   { "role": "owner" } }
```

`frame_key` is the thumbprint the Bridge handed the partner's page. The
partner's page passes `session_code` back to the Bridge; only the frame
that owns the key can redeem it, once, within a minute. A merchant that does
not exist is not created here — creation is `PUT /merchants/{ref}`, which a
partner may call from the same handler when its own records say the
merchant is new.

## Hiring without the sidebar

A tier 2 partner renders its own catalogue from `GET /listings` and starts
a hire with `POST /merchants/{ref}/hires`:

```json
{ "listing": "lst_bookkeeper",
  "overlay": { "routines": { "nightly-close": { "time": "23:00" } } } }
```

The answer is a hire in `pending_consent` and a `decision_url`.

## Decisions

Consent to a hire, approval of a write or a destructive action, and ending
a hire are **made on Nessie's origin in every tier**. The sidebar renders
them itself. A partner with its own interface opens the `decision_url` —
in the Bridge's frame, shown as a sheet, or in a window — where Nessie
draws the access list or the approval and the member presses, signed by
their decision key. The partner hears the outcome by webhook.

This is the hosted-checkout pattern, for the same reason: the party
integrating must not be the party that can say "the customer agreed". It
costs a tier 2 partner one frame it does not style. It buys three things:
the list a merchant agrees to is the list Nessie generated, not a copy; a
partner's backend cannot grant its own merchants' tools by asserting an
owner; and decision D19 holds without an exception.

Two things stay in the API because they are safe: declining, and answering
a confirmation the offer's policy classes as `allowed` with notice.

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

**This is a new event source, not a reuse of either existing one.** Nessie
has two (`docs/standards/internal-events.md`): *open* events, published by
an organisation admin with no trust level, no wake limit and no
confinement; and *catalogue* events, defined in code, whose untrusted wakes
are confined so tightly that no connector toolset is built at all. Neither
fits. As an open event a partner's payload would be unconfined and
unlimited; as an untrusted catalogue event a `day_closed` run could not call
the partner API it was woken to use. And a key-only publisher has no
merchant-team actor, which the open route requires.

A **partner event** is therefore its own kind, with these properties:

- **Declared.** A connection's manifest lists its event types with a
  payload schema ([api-connections.md](api-connections.md) → "Events").
  An undeclared type, or a payload that fails its schema, is refused.
- **Named** `<connection key>.<type>` inside the partner's own namespace.
  An offer's routine names the type; the connection it is bound to supplies
  the rest.
- **Deduplicated** on the partner's `id`, one delivery per routine.
- **Limited.** Each `(merchant, type)` has a wake limit per hour and per
  day, set in the manifest and capped by the programme.
- **Fired as the hire's captured origin** — the consenting member — never
  as the partner and never as nobody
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
| `DECISION_REQUIRED` | 409 | The action needs a decision on Nessie's origin; `details.decision_url` says where |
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
| Money | A UOA test tariff; nothing is charged; a monthly ceiling per partner | UOA's real plans |
| Connections | The partner's own approval is enough | Reviewed by Nessie staff |
| Sidebar | A "Test" banner | — |
| Models and tools | Real | Real |

Test data can be reset from the Console. A test merchant is a real UOA
organisation flagged as test, so that nothing in the path is simulated
except payment.

## SDKs

- **`@nessie/embed`** — the Bridge's loader types and a thin wrapper for
  `Nessie.init`, `open`, `close`, `on`.
- **`@nessie/partner`** — for Node: signing an assertion, minting a
  session code, verifying a webhook signature, typed calls generated from the
  OpenAPI document.

Every package in the repository is private today. Publishing these two is a
decision listed in [delivery.md](delivery.md); until it is made, the
documented HTTP surface is the product and the packages are a convenience.

## What a partner's own agent does

A partner that runs its own AI may want it to talk to a hired agent. That is
a message posted as a member, like any other — and, like any other member,
it cannot approve. The `/mcp` server is not
widened for it: its scopes exclude chat, runs and agents on purpose, and
publishing through it "is an approval, never a scope"
(`docs/standards/paired-agents.md`).
