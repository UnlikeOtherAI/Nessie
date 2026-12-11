# Personal SMS runtime

Verified personal SMS belongs to a separate SMS thread in the owner's selected-team PA
home. Each allocation, owner, verified sender and selected responder gets its
own thread. Replies use a private prepaid dispatcher; no Clients conversation,
contact, CRM suggestion or media-import job is created. The PA home is the
owner's history surface: its existing Conversations list (Classic) or expanded
PA sidebar row (Tree) opens `/channels/:homeId/threads/:threadId`. The owning
thread remains in the PA list even when a specialist authors the SMS reply;
`personalSmsResponderId` records that separate responder. The SMS recipient sees
only the SMS exchange. Web messages in this thread are not forwarded as SMS.

Passive messages use a sender-labelled private thread without a responder or
human author identity; see [SMS inbox delivery](sms-inbox-delivery.md).

## Authority and payment

Twilio signature verification and UOA's MessageSid-bound admission precede this
worker. The receipt must retain the same owner and allocation. The owner and
sender must still be active UOA members of the exact team; the sender's linked
epoch must match the receipt. Admission is accepted for five minutes, never as
a browser session. Reassignment, responder changes, opt-out and loss of the
manager's standing delegation stop dispatch.

The existing selected-team number assignment API accepts `agentId: null`,
`mode: "auto"`, `prepaidConsent: true` for a personal number's default PA. It
resolves the owner's existing PA home and creates the ordinary UOA-funded SMS
delegate. A selected specialist receives the same private transport. Neither
kind of responder is bound to the public Clients room for a personal number.
The grant payer remains separate from the sender and owner. The number's
responder setting manages its private standing trigger. Automatic reply must be
enabled when a verified owner receipt claims its run. The trigger delivery and
the original receipt's inference operation commit with that run.

A `personal_inference` operation claims each original receipt before paid work.
Owner retries reuse the canonical durable run and its checkpoint continuations.
Each guest calendar request that reaches owner review records a delivery on its
private standing trigger for that allocation and source. The number’s SMS and
voice settings control whether their corresponding requests can start a run.
A verified guest turn records its own delivery on the responder trigger in the transaction that claims inference. Both model calls check current sender and responder authority. A prepared guest reply pins the trigger and delegate revisions for delivery. Guest retries never invoke their bounded model turn again, even if the responder
changes. A lost guest model result remains uncertain; there is no provider-result
recovery endpoint, so it cannot safely regenerate that response. A new SMS is a
new turn.

Every reply reserves and claims its exact body/number/allocation/segment bound
before Twilio. A crash or lost provider result never sends again. Its financial
operation retains the hold for reconciliation. A known MessageSid is retried
only for settlement. Reusing a dispatch ID with different content is refused.

## Current capability boundary

Owner SMS queues the ordinary durable agent runtime, with its private context,
memory and tool policies. The verified owner is the inference principal; the
outbound SMS keeps the separate UOA standing SMS grant. A manager is never
substituted as the owner or inference principal. The run rechecks its original
receipt, allocation, selected responder revision and live owner membership at
kickoff and before tools. Existing live-browser-only and approval requirements
remain enforced. The transport polls the exact persisted `run-reply` for up to
24 hours and rechecks its disclosure basis before sending it. Changed grants,
expired authority and unknown results never start a replacement run.

The guest surface uses bounded model action selection, with no general tool executor,
attachments, memory retrieval or delegated agents. It reads only prior SMS rows
in this sender's thread, and receives only the responder's name and bounded SMS
instructions.
Owner web chat, calendar data and other private context are never loaded for a
guest. Explicit incompatible provider, subscription and local model selections
are refused rather than silently replaced. Replies are limited to 1600
characters, with at most eight per hour and thirty per day per conversation.

Public-profile lookup and guest access to owner tools/private history are not available.
Unsupported actions must be described as unavailable. MMS media is not read.

## Verification

Use an exclusive migrated database on Maxis:

```
DATABASE_URL=... pnpm exec turbo run test:personal-sms --concurrency=2
```

The focused tests cover scope forgery/reassignment, private receipt routing,
absence of Clients rows, prepaid claim ordering and uncertain-send replay.
Provider calls in tests are fixtures. Live Twilio delivery, configured UOA grant
availability and customer-visible history navigation still need integrated
verification before activation. No live provider mutation is part of this
tranche.

## Validation environment

The isolated Maxis checkout can compile the changed team-admin package. Full
worker typechecking also requires the private `@deep/agent` package's built
exports. The available native PostgreSQL 17 installation lacks pgvector's
`vector.control`; fresh Nessie migrations require it. Until those dependencies
are available, the database scenarios and full worker build remain unverified.

Owner-runtime regression tests cover original-run reuse, changed responder/grant
refusal, expiry and missing durable receipt authority. Ordinary PA tools remain
subject to their existing UOA, disclosure, resource and approval checks. This
transport does not turn an SMS admission into a browser session.

## Guest availability and scheduling requests

A separate model-selected JSON action chooses a plain reply, a free/busy query,
or a scheduling request. No keywords classify the SMS. Free/busy reads the
owner's connected Google calendar through the existing scoped credential
coordinator and returns only busy start/end times. It accepts at most seven days
within the next 31 days. Calendar errors and missing calendars are unavailable,
never an empty/free calendar. Google documents per-calendar errors in its
[Freebusy response](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query).

A scheduling request creates a separate private PA conversation, visible in the
owner's Conversations list, and queues a confined owner run. The only permitted
mutation is `calendar_event_create` with the exact requested title/start/end.
The existing approval card requires that owner even when there are no attendees
or an existing standing Calendar consent. Rejecting or ignoring the card cannot
create an event. Guests receive only `awaiting_owner`, never private run output,
event identifiers, attendees or calendar details. This version creates an event
on the owner's calendar without emailing invitations. The guest's supplied title
is shown to the owner as request data, never interpreted as permission.

No published owner-profile source has been configured for this SMS surface;
the guest does not receive private system instructions or remembered facts as
“public information”. Real Google account, owner approval/resumption and rendered
history proof remain required integration checks.

## Unverified sender refusal

A denied sender never starts a model run. Provider-authenticated delivery remains
visible in the allocated team's Clients inbox or, for a personal number, an
inert sender-labelled conversation in the owner's private PA home. The sender
has no human author identity; [SMS inbox delivery](sms-inbox-delivery.md) defines
the delivery, recovery and privacy boundaries.
When the team or personal number has an active prepaid responder grant, the private dispatcher
sends one fixed verification-guidance SMS per sender/allocation/UTC day. The
ordinary reserve, claim, opt-out, readiness and receipt lifecycle still applies;
there is no unbilled TwiML reply. Missing funding or provider readiness means no
outbound message. STOP/START/HELP and recovered historical receipts do not send
this notice. The generic text reveals no owner identity or verification status
beyond this number's admission policy.

Branded senders and short codes receive no verification notice or other automatic
reply. The webhook acknowledges denials with empty TwiML. Its former `<Message>`
response bypassed prepaid admission; refusal delivery now uses the same durable
financial path as every other SMS. Worker kickoff, tools, calendar reads and delivery reissue the exact MessageSid,
number, owner and selected-team service assertion through the shared team-admin
SMS admission client. UOA can refuse a removed phone factor independently of
membership/token-epoch checks. No new human session is minted. API and worker
use the same service-key/private-JWK configuration and response validation.


Approval resumption transfers the SMS operation's current run binding in the
same transaction that consumes the canonical checkpoint. The immutable receipt,
responder and thread remain bound; `rootRunId` records the first run. An owner
SMS poll that races this transfer waits instead of sending the parked run's
reply. Booking continuations retain their exact event-field restriction and
fresh UOA checks. Database-backed approval/resumption proof remains unavailable
until an isolated migrated pgvector database is provided.

Owner model selections use the canonical runtime's provider and funding
admission. The bounded guest renderer still refuses unsupported provider,
subscription, local-inference and routing-profile selections. Free/busy output
is clipped to the requested bounded window before entering the guest model.

### 2026-10-21 focused verification

On the isolated Maxis checkout, revision `4f9fa75087`, the bounded Turbo command
with worker, team-admin and comms-google filters passed all 35 tasks in 58 seconds:
16 worker tests, eight team-admin tests and three Google Calendar tests passed.
The two PostgreSQL scenarios were explicitly skipped because no exclusive
migrated pgvector database was available. Scoped ESLint passed. Team-admin and
Google production compilation passed as Turbo dependencies.

The required worker rebuild and the API typecheck were attempted separately.
Both stopped on unavailable `@deep/agent` type declarations and resulting
implicit-any errors in existing worker context modules; neither reported errors
in this tranche's changed files. No live SMS, calendar mutation, database-backed
approval/resumption or rendered owner approval journey was exercised. These
remain acceptance gates, not evidence supplied by the pure tests.

## Personal telephone guests

The API and worker now share the bounded guest calendar and booking services in
`@nessie/team-admin`. Existing SMS operation keys and purpose stamps remain
valid. The transport-neutral agent-run starter and billing identity capture
also live there; the worker entry points re-export them.

An inbound `personal_guest` call exposes `owner_availability({start,end})` and
`request_owner_booking({title,start,end})`. The first returns only busy ranges
clipped to the requested window. The second returns `awaiting_owner` and an
opaque request ID. It creates no calendar event on the telephone tool path.
Neither tool reads event titles, attendees, descriptions, owner instructions,
private conversation history or the owner review result. Owner, team-member,
unknown and outbound scopes do not receive these guest tools.

Every tool rechecks the active paid call, its original grant, selected-team
allocation and responder revision, UOA caller/owner admission, and the owner's
live selected-team entitlement. Model speech and tool-result continuations keep
the existing prepaid Ledger voice session; public web search keeps its existing
Ledger tool charge and attribution. Google free/busy has no invented Ledger
price. The private review uses the owner's ordinary metered inference identity,
never the guest or the voice grant payer as the owner.

Booking requests use the call ID plus provider tool-call ID as a durable key,
reject changed arguments on replay, and admit at most three requests per call and 30 per caller/allocation in 24 hours.
They appear as **Telephone scheduling request** in the owner's existing private
PA Conversations list. The ordinary approval card is the confirmation doorway.
Only the exact title/start/end may reach `calendar_event_create`; standing
consent and family exemptions cannot bypass owner approval. Approval checkpoint
resumption transfers the voice booking operation atomically.

An ended call does not erase its review request. For up to 24 hours from call
creation, review execution rechecks UOA caller and owner, the original owner,
allocation and selected responder binding. It does not require a still-open
media lease or spend under the ended voice reservation. Changed ownership,
removed membership or revoked phone eligibility refuses the request. No review
transcript or private result is returned to the caller.

Focused verification is `turbo run test:telephone test:personal-sms` with API,
worker and team-admin filters and bounded concurrency. A dedicated migrated
pgvector database is still required for persisted approval/resumption proof;
fixture tests do not establish live call, Google mutation or rendered approval
success. This change adds no UI surface and does not activate live calling.

### 2026-10-21 telephone guest verification

On the isolated Maxis checkout at `10395e5fdb`, scoped ESLint passed. The bounded
Turbo run of `test:telephone test:personal-sms`, filtered to worker and team-admin
with concurrency one, passed all 36 tasks. Team-admin reported 12 telephone and
nine SMS passes; worker reported four telephone and 17 SMS passes. These are 42
test executions with overlap between suites, not 42 distinct cases. Two
database-dependent SMS cases explicitly skipped; no migrated database coverage
is claimed. Team-admin production compilation passed as a Turbo dependency.

Self-review and focused tests caught and repaired booking replay comparison
that depended on JSON property order, and a shared availability export typo.
The final run covers both fixes, exact-team authority fixtures, unchanged SMS
operation identity, and voice approval-continuation binding transfer.

The combined API gate and required worker rebuild were attempted, but the
worker prerequisite stopped on unavailable private `@deep/agent` declarations
and resulting type errors. API telephone tests therefore did not execute.
Full worker compilation, persisted approval/resumption against an exclusive
migrated pgvector database, the rendered owner approval journey, real Google
mutation and live telephone proof remain outstanding. No provider calls or
shared database mutations were performed for this verification.

Owner reply admission compares the current account link's subject and token version with the verified receipt and checks the allocation still belongs to that subject before creating a run. Before dispatching a completed reply, it compares the original run delivery's Trigger ID and revision with the current responder's Trigger. Replacing or renewing that Trigger withholds the old reply.
