# Managed WhatsApp customer connection

Implementation is in progress. The provider adapter and durable customer signup
are implemented; production activation, funded incoming-message intake,
WhatsApp pricing/prepaid settlement and message sending remain outstanding.
The US1 transport now supports one-attempt text and Content API template sends,
with exact account/address receipt binding and per-dispatch status callbacks.
This is not yet wired to customer Send: durable UOA admission, service-window
enforcement and current template approval must precede dispatch. Template sends
omit Body and MediaUrl; an uncertain response is never retried by the adapter.
The shared reply policy reports WhatsApp's 24-hour customer-service window and
1,600-character transport limit. Facebook's Human Agent permission never extends
the WhatsApp window. This policy is not proof of funded dispatch or delivery.
Keep `NESSIE_WHATSAPP_TECH_PROVIDER_APPROVED` unset until those gates and the
one-time Meta/Twilio provider approval have passed. A connected provider sender
currently creates a **read-only** channel, never permission to spend credits.

## Home and entry points

The home is Admin > Client tools > Channels. The existing Add channel dialog,
also reached from Clients, owns the WhatsApp form. A team administrator who is
not an organisation administrator receives a direct Connect WhatsApp action;
other providers retain their existing entry permissions. A selected team's
operation is restored from `?whatsapp=<session-id>` after the external browser
returns. Changing teams cannot read or complete that operation.

Open channel reaches the same Channels detail surface. A linked, read-only
WhatsApp number shows its messaging limitation and an Inbox doorway; it does
not offer the email handover form or an unrelated template provider. Existing
channel access controls remain on that surface.
Their names are resolved through the shared live selected-team identity
resolver. A UOA-backed organisation never reads a stored profile as a fallback;
an unavailable directory leaves access loading failed instead of naming people
from an obsolete copy. Grants remain product-specific references.

The person enters a controlled number and internal channel name, then continues to the
fixed API-origin signup page. Facebook's Embedded Signup runs there with the
customer's own Meta login, business selection and number verification. Browser
completion returns to the saved Nessie route; a native shell keeps Nessie open
and uses the system browser. Nessie then confirms with the currently signed-in
person and starts durable provider reconciliation. No administrator Facebook
session, customer developer app, pasted token or webhook configuration is part
of the customer journey.

The fixed page must be an exact allowed JavaScript SDK origin in the
Nessie Connect app. On 6 November 2026, `https://api.nessie.works/` was added to
both Allowed Domains for the JavaScript SDK and Valid OAuth Redirect URIs,
alongside the existing `https://nessie.works/`, and checked again after reload.
See [the setup receipt](whatsapp-setup.md) for the actual provider state.

## Contracts

Authenticated routes are under `/api/comms/whatsapp`:

| Method/path | Purpose |
| --- | --- |
| `GET /status` | Current provider availability and selected-team management permission |
| `POST /connect` | Freeze number/name/locale under a caller's idempotency UUID |
| `GET /connect?cursor=…` | Caller-owned unfinished operations, 25 per page |
| `GET /connect/:id` | Original operation, provider progress and eventual channel |
| `POST /connect/:id/relaunch` | Rotate an unconsumed, unexpired browser handoff |
| `POST /connect/:id/complete` | Recheck the person and commit provider registration intent |
| `POST /connect/:id/cancel` | Stop before provider registration; retain the record |
| `POST /connect/:id/resume` | Explicitly renew the original person's authorization |
| `POST /connect/:id/retry` | Retry only a definite provider refusal; preserve its evidence in the audit chain |

All human writes require the existing JSON/origin gate, live selected-team
management authority and the actual caller's admitted source. Operation IDs
alone grant no access. A new login cannot silently replace the saved authority.
Explicit recovery by the same person may renew it without changing the team,
number, business account or existing provider identities.

The public `GET /api/comms/whatsapp/signup` page receives a one-use 256-bit
capability in its fragment and removes the fragment before loading Meta's SDK.
Only its non-secret return mode survives in the browser history entry. Reloading
an expired same-tab handoff still offers Return to Nessie; no token, operation
ID or provider credential is retained in that history state.
`POST /signup/exchange` consumes its hash and returns a separate in-memory
browser capability; `POST /signup/result` accepts only that capability and exact
server-origin JSON. Neither route reads Nessie sign-in cookies. The browser
accepts structured Embedded Signup events only from the exact permitted
Facebook origins during an active attempt. It waits for both the finish event
and the login callback's exchangeable code, in either order. The backend
exchanges that code under Nessie's own app, reads the selected WABA's phone
numbers and verifies the exact E.164 number's `VERIFIED` status. It captures
Meta's business display name for registration; the person's Nessie channel name
remains an internal label. Unproved IDs
cannot authorize provider creation. The business token lives only in memory;
the immutable, unique app/code hash supports safe retries after a lost response.
Only the subaccount's verified Twilio sender receipt can attach a channel.

This read-only proof follows Meta's [code exchange](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider)
and [phone-number API](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers).
Twilio still owns registration, webhook subscriptions and delivery.

Under Meta's current account model, `wabaId` is the Messaging account ID;
it is not the identity container that owns the phone. Existing API phone IDs
and `/<wabaId>/phone_numbers` remain compatible in the current phase. Standard
Embedded Signup can share an existing WhatsApp account without deleting its
number and creates a Messaging account for the partner. Do not require the
planned 2027 WAAC callback fields. The [existing-number contract](whatsapp-existing-numbers.md)
records source eligibility, PIN differences, routing and SMS account custody.

Two-way support on a shared number also needs a verified incoming-message route.
Signup preserves existing routing. Meta offers a read-only roles API for the
calling business, but configuring primary responders is currently UI-only.
The implemented read-only channel must not imply that this review, funded
traffic admission or actual inbound delivery has passed.

## Durable custody and recovery

Incoming addresses accept both E.164 numbers and Twilio's opaque business-scoped
user IDs (`CC.ID` and `CC.ENT.ID`). The exact address survives provider readback,
Inbox stream creation and contact resolution. Phone identities remain shared
inside the selected team; opaque identities are scoped to the connected channel
account until broader portfolio custody is attested. Letters are never removed
to infer a phone number, and an unverified `ExternalUserId` alias cannot merge
contacts. This follows the provider's
[username addressing contract](https://www.twilio.com/docs/whatsapp/key-concepts#usernames-for-users).
The focused gate includes malformed-address checks and signed HTTP intake of
a username-only message through actual PostgreSQL and synthetic provider readback.

`comms_whatsapp_connect_sessions` retains product references, input and original
authorization; it stores no UOA profile or membership mirror. A business is
globally pinned to one selected team and WABA, and a number to one sender.
Composite foreign keys bind the eventual endpoint to that same team. Database
guards prevent moving established business, number, account or sender bindings.

Each business receives a dedicated US1 Twilio subaccount. Its Auth Token is
sealed with the deployment key ring and purpose `comms.whatsapp.credential`;
the ordinary durable-secret rotation inventory includes it. Tokens never enter
customer responses or browser storage. IE1 SMS routing, allocations and phone
number ownership are not changed by this adapter.
Consequently, the adapter does not yet onboard a Twilio telephone number still
owned by the parent into a child-account WhatsApp sender. Twilio requires the
physical number and sender to have the same account owner. Implement coordinated
SMS/account custody before offering that case; do not treat it as external BYON.

Row leases fence replicas. Before creation, the backend commits the attempt's
identity. After a timeout or restart it searches for that existing account or
sender rather than issuing another create. An absent search result does not
prove that an uncertain create failed. Such an operation remains visible while
reconciliation checks for its receipt. A definite rejected mutation can be
retried only through the explicit recovery transition; its prior timestamp and
code are appended to the audit chain before the new attempt. No pending row is
deleted to make the flow pass.

The API maintenance task resumes committed registration after page closure or
process restart. Shutdown aborts provider work and stops the timer before
database teardown. Before each external creation and endpoint activation, it
rechecks the saved person's original authority. Outages and revocation retain
the operation; neither can authorize another user's login or team.

## Configuration

Backend-only configuration uses:

- `NESSIE_WHATSAPP_META_APP_ID`, `NESSIE_WHATSAPP_CONFIGURATION_ID`,
  `NESSIE_WHATSAPP_SOLUTION_ID`: approved public app/configuration/partner IDs.
- `NESSIE_WHATSAPP_META_APP_SECRET`: backend-only app credential for the
  one-use code exchange. It never enters page configuration or logs.
- `NESSIE_WHATSAPP_PUBLIC_ORIGIN`: the exact approved HTTPS API origin.
- `NESSIE_WHATSAPP_GRAPH_VERSION`: optional SDK version; defaults to the
  existing Meta client's current configured default.
- `NESSIE_WHATSAPP_TECH_PROVIDER_APPROVED=true`: the explicit admission gate;
  it remains off during implementation and provider review.
- The existing `TWILIO_ACCOUNT_SID` and US1 Auth Token. An IE1 deployment uses
  `TWILIO_US1_AUTH_TOKEN`; it never substitutes IE1 messaging credentials.
- The existing deployment at-rest key ring and human-authority service.

The registered callback URLs are sender-specific under
`/api/comms/webhooks/whatsapp/:senderId/{inbound,status}`. Both accept only
bounded form requests, reject repeated fields and verify every original field
against the exact installed HTTPS URL using that business's sealed subaccount
Auth Token. Parent credentials, another destination, another sender and extra
query parameters cannot enqueue a receipt. An outgoing attempt may override
the status URL with its frozen `?send=<uuid>` correlation.
Sender-level and attempt-specific callbacks retain separate immutable receipts
for the same message and status. Each URL deduplicates independently, so a
sender callback arriving first cannot block recovery of a lost send response.

Signed notifications are captured atomically with queue work before a provider
read, including arrivals before the channel exists. The worker independently
reads the exact account/message resource and verifies direction, addresses,
creation time and media count. Its accepted snapshot is immutable. A provider
outage retains the original receipt; a maintenance sweep schedules new recovery
work without deleting receipts or editing exhausted jobs. Projection uses the
same stream, conversation fences and attachment queue as SMS. The callback's
body is not the Inbox message. Delivery readback must match the exact outgoing
attempt, recipient, body and dispatch interval, and cannot reverse a read receipt.

Files use the receipt's pinned endpoint and account. Credentials go only to
Twilio's fixed origin and are stripped before following a media CDN redirect.
No incoming phone address becomes a UOA person or agent authority. Automatic
WhatsApp agent work remains off. Canonical prepaid funding for standing inbound
liability and complete fee settlement are still required before production
registration or intake is enabled; read-only UI alone does not stop provider
charges. Synthetic receipt tests do not establish charged production delivery.
The outstanding cost-source question is recorded in
[billing evidence](whatsapp-billing-evidence.md).

## Verification

With the dedicated migrated PostgreSQL `DATABASE_URL` exported, run
`pnpm exec turbo run test:whatsapp --filter=@nessie/comms-meta --filter=@nessie/team-admin
--filter=@nessie/api --filter=@nessie/worker --concurrency=2`. Coverage includes real database
concurrent claims, one-use browser capabilities, ownership changes, wrong-team
access, late provider discovery, definite refusal, original UOA assurance and
credential custody, exact Meta WABA/number/verification proofs, plus existing
SMS regional routing and secret rotation.
After shared intake or delivery changes, also run `test:sms-inbox` through Turbo
for `@nessie/team-admin` to protect existing SMS projection. The worker gate
checks receipt-bound attachments and credential-free media redirects; the API
gate covers independent callback deduplication and live channel-access names.
HTTP/provider transports in these checks are synthetic. They do not establish
Meta approval, a production sender connection or charged WhatsApp delivery.

The headless desktop/phone journey at 1280 × 900 and 390 × 900 has passed on
Windows Maxis against this worktree's API and dedicated PostgreSQL. It uses the
real Channels entry point, fixed-origin handoff and persistence while replacing
only Facebook's SDK and provider HTTP. It covers first-time and returning
connection screens, invalid input, Facebook cancellation, missing permission,
definite refusal and explicit retry, page closure, delayed provider discovery,
pending registration, connection, cancellation and missing configuration.
The API timer recovered the same accepted sender without another create.
Revision `8924a6ac26f5cd80df98a13b9a069c0005e0ce8d` passed all 59 focused
tests without skips, the API/admin type-check graph, scoped ESLint, translation
and navigation gates. Its 32 successful desktop/phone images are under
`D:\BuildArtifacts\nessie\outbox-1568\whatsapp-after`; the matching catalog
Before images use base `0903a9025686c675424720e9350733cadf11b1b1` under
`whatsapp-before`. Other connection states have no base equivalent. The base
catalog uses matching synthetic directory/status DTOs; the After journey uses
the actual API and database with synthetic external providers. Screenshot
review found misleading readiness copy, a permission-recovery dead end and a
missing return route on the Facebook page. Those findings are fixed in all
seven supported locales. Connected is informational and explicitly says that
messaging is unavailable; permission recovery asks the original person to sign
in again or have their access restored. The entry, cancellation and failure
screens offer Return to Nessie, with a close-tab instruction when browser
history cannot return to it. The number fixtures use the UK fictional range.

The follow-up headless journey passed at both widths, covering 40 successful
images, including hosted failure, completion and expiry. The final completion
copy was additionally exercised with the actual generated page and a synthetic
SDK/HTTP response at both widths: its sign-in instruction is replaced by the
instruction to return, and Continue is hidden. A full rerun after that final
copy adjustment was blocked because another worktree occupied admin port 5467;
its process was left alone. API/admin type checks, scoped ESLint and all seven
locale translation checks passed for the review fixes.

The subsequent receipt-intake gate passed 108 tests without skips on Windows
Maxis: 19 API, 44 provider/domain, five worker attachment, and 40 existing SMS
Inbox cases. API, worker and team-admin type checks passed through Turbo, and
the worker was rebuilt. The isolated database now has all 731 migrations.
These checks use synthetic external HTTP and actual PostgreSQL; browser intake
verification subsequently passed at both widths; charged production checks remain outstanding.

Revision `629beaad0942b8491ff52e402070b7284ef882cb` passed the headless
1280 × 900 and 390 × 900 journeys on Windows Maxis, using API/admin ports
5466/5467 and the dedicated database. Both runs opened the linked channel,
loaded its access controls, followed Inbox, and opened the independently read
message in the actual conversation reader after duplicate signed callbacks.
The new occupied-number case recovered by correcting the number without
disclosing another person's operation. Interrupted fixture runs retain their
evidence; a database lease allocates unused fictional numbers for each run.
`result-1280.json` and `result-390.json` preserve the exercised revision and
flows beside the screenshots. The unchanged Inbox reader is asserted without
adding an unrelated PR screenshot. The callback-correlation regression and
live identity-reader check also passed: 20 API tests, no skips. API/admin/
worker/team-admin type checks passed through Turbo. These results do not
establish live Twilio or Meta messaging.

The follow-up visual review inspected all 12 newly pictured states (linked
channel, occupied number, and hosted failure, completion, expiry and new-tab
entry, each at both widths). Its accuracy fixes are applied in every locale:
the channel list says Not active yet, the number error gives a conditional
recovery route, and hosted completion/expiry name the next step. The number
error now belongs to the phone field and clears when that number changes;
failure text precedes Try again, and the channel action says Open Inbox.
The suggested no-action reassurance was not adopted: credit funding may still
require customer action once canonical billing is connected.

Revision `c64215629b02f701eca5fc9b817fbb25e9b8e436` passed both complete browser
runs after those fixes, with 47 successful screenshots. They also prove phone
Back to Channels and reopening the same channel, plus reloading an expired
same-tab handoff and returning to the original connection. Only the non-secret
return-mode boolean survives in history state. The final changed screenshots
were visually checked at both widths. The full root lint passed all 48 package
tasks, and the focused API/admin graph passed 84 tasks including 20 API tests.
The matching result JSON and revision-labelled lint logs are retained under the
artifact directory above. External providers remain synthetic in these checks.

The review's suggested provider-failure causes were not adopted: this backend
already verifies the completed Facebook proof. Recovery instead points to the
number's status in the Meta business account. Another administrator cannot
take over an original-owner-only connection, so the instruction asks for access
restoration. Cancel remains an explicit pre-registration action; it does not
claim to start another connection automatically. Sending remains
outside this connection gate until the [managed WhatsApp delivery requirements](../plans/2026-11-05-managed-whatsapp.md)
are met; SMS rates and segments cannot stand in for WhatsApp billing.

Revision `6b2bf8b8fc18456f69162ccb35e004d15f36c3b8` passed 73 focused
WhatsApp tests without skips and the API/team-admin typecheck graph (79 tasks)
on Windows Maxis. Its complete 1280 × 900 and 390 × 900 headless journeys
passed against the same dedicated PostgreSQL and ports 5466/5467. The phone
journey delivered an opaque username through signed callback/readback and
opened it in Inbox without turning its digits into a telephone number.
Evidence is under `D:\BuildArtifacts\nessie\outbox-1568\whatsapp-address-6b2bf8b8fc`.
External provider traffic was synthetic; these checks do not establish live billing.

The message transport additionally enforces the 24-hour window at the outbound
boundary. Template sends read both the owning account's Content resource and
its current WhatsApp approval from the fixed US1 Content API. Name, language,
category, text and exact substitutions must match the prepared wording; paused,
changed, foreign or unavailable approval cannot fall back to free text. Missing
variables cannot send the provider's sample values. This text-template transport
does not interpret an AWS approval as Twilio authority or admit paid work on its
own. The existing template submission surface still needs its Twilio lifecycle
integration. The provider contract is documented in
[Content API endpoints](https://www.twilio.com/docs/content/content-api-resources).
The message-policy follow-up passed 77 focused provider/API tests without skips,
the 79-task typecheck/test graph and all 48 root lint tasks on Windows Maxis.

Twilio Content operations now share `whatsapp-template-provider.ts` with the
dispatch approval check. Content creation, approval submission and status reads
are separate operations: their caller must persist an attempt before each
mutation and store the Content SID before requesting approval. Read-only
discovery follows bounded, fixed-origin pagination and checks exact names and
wording; ambiguous matches or incomplete pages never authorize another create.
Lost or contradictory mutation responses remain uncertain. This adapter does
not yet replace the AWS template submission surface or supply its durable
operation coordinator. Authentication templates require a different content
type and are explicitly refused by this text-template adapter.
The final provider gate passed 62 tests without skips and all 38 typecheck/test
tasks on Windows Maxis, with scoped ESLint also passing. A read-only request to
the actual owning account's US1 Content v2 search returned the documented
`contents`/`meta` response and no matching Nessie templates. Creation and
approval mutations were tested with synthetic HTTP; no live template creation,
approval or customer-facing lifecycle completion is claimed.
