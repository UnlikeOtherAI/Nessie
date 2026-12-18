# UOA session assurance custody

UOA owns authentication assurance. Nessie stores only an encrypted UOA-issued
reference and immutable product provenance; a credential epoch or matching
subject cannot replace that proof.

## Custody and publication

`UoaAssuranceCredential` stores the confidential reference under the independent
at-rest encryption key ring with purpose `uoa.assurance`. Its random local UUID
is the only custody value carried by `UoaSessionIdentity` in access JWTs, queued
work and personal authorizations. The row binds the original UOA assurance id,
subject, exact client domain, organisation, team and epoch. Connection id is
captured only when UOA signs `assurance_connection_id`; absence is never inferred
from an email or provider label. The source refresh family is linked when the
local family or its successor is committed.

A verified code/debug/refresh exchange commits encrypted custody before using
its proof for admission. This creates no membership or local session. A failed
admission can leave an expiring encrypted reference, never a locally authoritative
allow. Session issuance and refresh rotation publish its stable custody id in
the same transaction as their local family/successor. Previous records retain
their immutable scope so queued work never borrows a later session's context.

`createUoaSubjectAssertion` and billing actors resolve and decrypt the exact
custody id at the signing boundary. A missing, expired, revoked or differently
scoped row cannot borrow another proof. Confidential references never enter Me,
queue payloads, logs or browser redirect parameters. At-rest key rotation covers
both refresh credentials and assurance custody.

## Live admission

Ordinary session refresh retains the new refresh token expiry returned by UOA,
capped by the original assurance expiry. The previous transport token's expiry
does not cap its successor: doing so would prevent UOA-authorized sliding renewal.
This does not extend assurance, revive an expired token or change revocation checks.
Nessie's signed UOA configuration requests seven days for an unremembered login
and thirty days for a remembered login, with remembering enabled by default.
This policy applies to newly issued sessions; existing credentials retain their
issued deadlines. UOA's original assurance remains an absolute upper bound, so
ordinary transport rotation alone does not promise indefinite sign-in.

`validateUoaAssurance` performs a fresh authenticated
`POST /org/assurance/validate` for the captured scope. It returns allowed, denied
or unavailable; failures never reuse an allow. `recheckBy` remains an absolute
UOA deadline, capped at thirty minutes from the read (`UOA_DECISION_MAX_AGE_MS`,
the same ceiling UOA itself applies), and may not slide forward
without a new authoritative read. UOA's server-owned minimum assurance version
refuses legacy assertions lacking proof; a Nessie setting cannot downgrade it.

UOA's `GET /org/me` validates the proof its assertion carries inside its own
transaction and reports it as an `assurance` object, in the validate route's
fields plus `org_id` and `team_id`. When that object names exactly the
identity's organisation and team and is active and unexpired
(`assuranceReportedByOrgMe`), admission uses it and makes one UOA call instead
of two. A read that reports nothing usable, including from a UOA that predates
the object, is followed by the separate validate call as before. A read UOA
refused or could not answer decides the admission by itself (denied or
unavailable); the validate call is not made, so a session UOA no longer accepts
costs one call. The same sixty-second cap applies to either source.

Explicit team switching obtains UOA's verified target successor before signing
service-access confirmation with that target proof. Confirmation remains the
ordinary product service-access operation, independent of custom SSO billing.
A lost confirmation response preserves the pending intent so replay recovers the
same upstream successor before any local successor is published.

## Delivery state

`POST /api/auth/uoa/revocations` is a machine-only intake. It verifies the original
JSON bytes with the independent `UOA_REVOCATION_KEYS` overlap keyring, delivery
timestamp, exact `UOA_DOMAIN` audience and complete scope before recording a
receipt. The environment value is a JSON map of key IDs to separate consumer
secrets, with at most three overlapping versions; it never contains the UOA
OAuth client secret. UOA enables delivery only after its operator registration
and consumer readiness handshake. Customer setup remains entirely in UOA.

Signed delivery and the authenticated pull fallback share one idempotent
receipt keyed by consumer and event ID. A conflicting reuse of an ID refuses
the delivery. The worker owns the bounded thirty-second reconciliation sweep
under its cross-process sweep lock. It records a feed page and its opaque cursor
in one transaction. An expired cursor starts a full live proof walk with a
high-water checkpoint captured **before** the walk; subsequent feed reads cover
events that arrived during recovery. An upstream outage retains the pending
receipt and progress for retry.

Events trigger fresh UOA validation of exact captured proof; a delayed event
cannot revoke a newer proof UOA still accepts. A refusal revokes that immutable
custody record and its captured agent/voice credentials transactionally. A
refresh family is revoked only when its current custody still matches, so an
expired historical reference cannot kill a valid successor. Organisation or
connection events never increment the person's global token version. The
worker erases expired custody ciphertext in batches of one hundred with
`FOR UPDATE SKIP LOCKED`; it leaves queued work and durable records intact.

These mechanisms do not complete the durable-profile/hierarchy/membership
migration, every personal-grant capture and dispatch recheck, or enterprise
activation. The [enterprise plan](../plans/2026-10-17-organisation-enterprise-sso.md)
keeps those release gates explicit. Local focused tests and an actual connected
UOA deployment must verify receiver, pull recovery and use-time admission before
the product advertises readiness.

## Agent credentials

Issuance and every MCP agent call use one captured-proof admission owner. For a
UOA-bound organisation, the stable person reference and exact selected team
must match the immutable custody record; current UOA authority supplies roles.
A local membership projection cannot authorize a bound agent. Missing, corrupt,
expired or revoked proof refuses access, including tools that only read data.
An upstream outage returns a retryable failure rather than local access.

A credential bound to the approver's sign-in (a device grant without refresh)
expires no later than its original assurance, and the pairing prompt and token
response report the date. A refreshing connection instead holds UOA agent
connection grants: a separate UOA authorization that lasts until revoked or 90
days unused, rechecked by UOA on every use and never a session proof (see
[lasting connections](paired-agents.md#lasting-connections)). A local refresh
still never extends a session proof; custody rows of kind `agent_grant` follow
UOA's answer, and the revocation feed and recheck walk session proofs only.
Device-grant redemption and credential creation commit together. A transient
UOA failure rolls back redemption, so the same approved request can recover
without deleting or recreating it.

## Voice and retained delegation provenance

Voice device issuance and rotation use the same captured-proof admission as
agent grants. Bound credentials retain their original custody ID and cannot
extend beyond its expiry. A voice call keeps that original ID and epoch through
team switches; new tool calls and credential rotation recheck that source.
An unavailable upstream remains retryable.

Native and web push registrations and executor pairings carry the originating
identity proof as product delegation metadata. Personal inference challenges
and grants retain that source separately from their public principal. Personal
inference never reconstructs its source from a later login. A computer can
receive a new grant from its verified owner as described below. These columns
are migration prerequisites. Activation also requires the corresponding
delivery, worker and revocation paths to pass their focused gates.

### Computers hold their own grant

A paired computer's owner identity (`Executor.pairingUoaIdentity`) is the
computer's own UOA agent connection grant, not the sign-in it was paired from.
Right after a code claim, an enrollment confirmation or a Confirm captures the
owner's live sign-in proof, the API issues a grant from that proof whose
connection is the executor (`attachExecutorOwnerGrant`) and swaps it in. The
sign-in's deadline then no longer matters. The worker's
`executor-owner-grants` sweep renews the grant with `touch: true` once a day,
only while the computer's own signed heartbeat (`lastSeenAt`) is under a day
old, so a computer left off for UOA's idle period loses it. UOA rechecks the
person's token epoch, role and team membership on every renewal and use; a
refused renewal revokes the grant locally with everything captured from it,
and a revoked or removed computer's grant is revoked locally and in UOA. A
grant never counts as a person's sign-in: it cannot confirm ownership or pair.
Without UOA delegation settings or `NESSIE_API_PUBLIC_URL`, or when UOA
refuses, the computer keeps the sign-in's proof and its deadline as before.

After a successful member login, refresh or team switch, the API checks the
owner’s private computers heard from in the last day. A computer still using
its original sign-in can acquire its own grant even if retention has erased
that sign-in. A fresh owner session may have a newer UOA token epoch. The
session must be the one just issued, with current custody and an open refresh
family. The API requires the original person, organisation, selected team and
a signed machine connection. No grant comes from a heartbeat, a guest, an
administrator acting for someone else or a search of other sign-ins.

Only eligible computers cause a fresh UOA membership check. A per-owner,
per-team database lock serializes competing rotations. UOA issues one grant
per computer outside the write transaction. Under lock the API rechecks the
session, machine key, owner, generation and grant. A failed install retires
the unused grant. Requests never wait for recovery. Outages leave the old
pairing intact until the next successful session event. One inventory
notification to that owner in the selected team refreshes open computer
pages after any successful repairs. The grant sweep continues to renew
installed grants.

Removed or revoked computers and invalidated ownership cannot recover this
way. A revoked computer grant stays revoked, including after its proof is
pruned. If automatic recovery is unavailable the pairing owner can still
choose **Confirm it’s mine** on that computer. The existing
`POST /api/v1/executors/:executorId/owner-confirmation` checks their live
sign-in and exact team. Neither path changes an existing owner generation
or adopts retained session history. A pairing which predates those records
can enroll future sessions only.

### Saved proofs name a person

Control of a private computer binds to its owner, not to one login. Any live
sign-in of the owner, a phone or a second browser included, controls the
computer once ordinary live admission (revocation, token epoch, team
membership) has passed; a different person never does. A program's grant is
not a sign-in: only a grant one of the owner's own live computers holds
controls, which is what ticket work stands in with.

A ticket owner's or standing-policy author's saved origin works the same way
(`resolveUoaPersonStandIn`, offered by the human admission as
`personStandIn`). While the saved proof is live it is used. Once it has
expired, been revoked or been erased, the same person's other live custody in
the same UOA organisation, team and token epoch stands in: first the grant one
of their computers holds, then their newest open sign-in. The saved origin
itself never changes, so every fence that compares it still does. Live
admission still decides the stand-in, so a sign-out everywhere, password reset
or 2FA change (each a token-epoch bump), removal from the team or
organisation, or revoking the computer still ends the work.

Invitation attention rows retain stable invitation, organisation and team IDs
only. UOA provides their current names and invitation details at read time.

## Organisation settings and start intents

Nessie exposes live owner/admin status at `GET /api/v1/identity/organizations/current/sso`
and obtains a one-purpose UOA management URL through
`POST /api/v1/identity/organizations/current/sso/management-continuation`. Only UOA's live
`manage_sso` capability enables that action. The returned URL must use the
configured UOA origin and exact `/auth` management-entry query: source config
URL, `flow=organisation_management`, exact organization ID, random S256 challenge
and state. It carries no fragment, person token or authority and has no expiry.
UOA requires fresh independent authentication before minting its browser-bound
management continuation. Nessie exposes no enablement,
connection editor or SSO subscription gate.

A UOA tile opens the server-registered Nessie login entry with a bounded opaque
`sso_intent`. The existing local state/PKCE owner retains it and sends camelCase
`ssoIntent` to Nessie's normal authorize endpoint; Nessie forwards `sso_intent`
only for the configured UOA provider. Direct providers and unsupported native
redirects refuse that flow. The intent grants no admission by itself.

The shared display-cache implementation now lives in `@nessie/runtime`.
`invalidateUoaLiveCaches` discards bounded display reuse and the human-admission
decisions held for reads after an authority event; it does not turn the display
cache into an authorization source. The exact-team person
hydrator reuses the existing roster's bounded `subject_ids` filter. Missing or
unreadable identities remain null, never inferred as globally deleted and never
replaced by durable profile columns.


### App-owned proof resolution

Each API context and worker owns its encrypted-custody resolver. Signer settings,
roster request dependencies, billing actors and downstream identity clients receive
that resolver explicitly. Constructing another app cannot replace its database or
key ring. A captured custody identifier without an injected resolver fails closed
as unavailable; it never produces a proofless assertion. Resolver closures are
process-local service dependencies and never enter actor records or queued payloads.

The legacy display-directory and remaining product-reader migration is still in
progress. Its callers must bind their per-app resolver while moving to the live
identity boundary; server assurance readiness must remain disabled until the full
consumer inventory and focused flows pass.

Executor person names may be null while the canonical identity is unavailable.
The sharing, pairing-owner and standing-access contracts preserve the stable
person reference and render the existing translated Unknown user label. A
leftover local profile on a UOA-bound person is never a display fallback.

## Human work admission

`createUoaHumanAdmission` is owned by each app or worker instance. Its callable
boundary receives exact local organization, selected team and user IDs plus the
original captured `UoaSessionIdentity`. It verifies stable `User.uoaSub` and
organization/team bindings and checks local encrypted custody on every use.
A bounded decision map retains only live role/team decisions and their absolute
upstream deadline, capped at thirty minutes from the start of the authoritative
read. A hop never slides that deadline forward. Expired decisions require a new
UOA assurance and membership read, asked concurrently; outages never reuse a
prior allow. `prepare(scope, { fresh: true })` skips a held decision and
replaces it with the new answer. The decision map registers with
`invalidateUoaLiveCaches`, so a UOA revocation signal drops held decisions and
orphans reads in flight.

### HTTP request admission

`api/src/services/request-admission.ts` admits a UOA-bound selected-team request
from one human-admission decision, which also supplies the live organisation
role, team roles and team membership; it does not read `/org/me` a second time.
Every request first checks locally, uncached: the signed token, the person's
token version, the session's revocation and live refresh row, the selected team's
bindings and the encrypted custody row. Local revocation therefore refuses at
once. The person, session revocation, session row, organisation and selected
team are read together in one database round trip; their refusals are decided
in that order, as before (`api/test/request-admission-round-trips.test.ts`).

A GET or HEAD without an Upgrade header may then rely on a decision this
instance already holds, until UOA's `recheck_by` (at most thirty minutes from
the read). So may a write that only records the caller's own presence: a route
marked `presenceOnly` (`/api/v1/identity/presence/heartbeat`,
`/api/v1/identity/push-surfaces/heartbeat`) is admitted like a read and is never given an
answer to render from. A person whom UOA revoked or demoted can keep **reading** for that
long. It ends sooner on every replica when a revocation event revokes the
custody row (which revokes the session in the same transaction, so the
uncached session check refuses at once), and on every process when a revocation
receipt (pushed or pulled) or a directory webhook arrives: the receiving process
calls `invalidateUoaLiveCaches` and broadcasts a `uoa` control message over the
realtime NOTIFY channel (`PgRealtimeTransport.publishUoaChange`). Every API
process and standalone worker drops its held decisions for that organisation,
or all of them for a person-wide event. Reconnecting listeners drop all held
decisions to cover events they missed. Every other
method, every Upgrade, team switches, invitations, executor and credential
grants and every caller that already passes `fresh: true` ask UOA afresh. Writes
consume receipts from that fresh preparation. Inside the window a read makes no
UOA call; outside it one `/org/me` answers both questions when UOA reports the
proof it validated, and is otherwise followed by the assurance validation.
The read's request scope carries that `/org/me` answer to the handler, so one
request makes at most one `/org/me`. The held decision keeps the answer it was
read from, and a read admitted on it is handed a copy
(`seedUoaOrgMeRequestScope`): its handler renders from the answer its admission
rests on instead of asking UOA again, so a page's reads inside the window share
one `/org/me`. The copy goes with the decision on every invalidation above, and
a write is never handed it. Organisation-only recovery routes
(`sessionAuthority: 'organization'`) have no reusable scope. A GET/HEAD there,
or a heartbeat, may rely on an allowed organisation answer held for the same
thirty minutes per asker (`createHeldUoaRequestAuthorization`); a refusal or an
outage is never held, the same change signals drop it, and every other method
reads `/org/me` afresh. Billing routes verify the current organisation role and
team membership with UOA on every request. Admission builds no Me response; `GET /api/auth/me`
builds it on request.

`prepare(scope)` returns the decision and an opaque receipt for allowed work.
`consume(transaction, scope, receipt)` performs no HTTP: it rechecks stable
references, local custody and the original deadline. In a protected transaction
it takes a PostgreSQL `FOR SHARE` lock on that exact custody row and verifies
subject, organization, team, epoch, client, revocation and expiry using the
transaction connection. A concurrent revocation cannot pass this check and
commit ahead of the protected transaction. Callers prepare outside their locks
and consume inside the transaction owning the protected effect.
Unknown, serialized,
cross-instance, mismatched or expired receipts return `expired`, so a caller
prepares again outside its locks. Agent reads (`prepareAgentEntitlementScope`)
do so once, and answer an outage as `503 UOA_AUTHORIZATION_UNAVAILABLE`, never
as "agent not found": the client drops an agent a 404 names, so a lapsed or
unavailable decision used to blank a page that had already rendered it. Allowed decisions include live organization
role, team IDs and team roles. Public results and receipt snapshots copy their
arrays and maps so consumer mutation cannot change a later admission. Receipts are process-local and never queued;
queued work carries only the original stable identity and custody identifier.

The entitlement reader no longer reconstructs authority from the current
`ProductAccountLink`. A later login, profile update or team switch cannot lend
its identity or epoch to old work. Transitional stored-identity option callers
fail closed for a UOA organization until they carry explicit original proof.
Their option and call sites must be removed before readiness is enabled.

`prepareActorHumanAuthority` attaches a factory/receipt/scope carrier to an
in-memory authorized actor under an immutable private Symbol. Trusted object
spreads retain it; JSON, schema parsing and queued serialization discard it.
`consumeActorHumanAuthority` recomputes the entire original actor and selected
scope before transaction consumption. No public field or copied role can
supply that carrier. Workers prepare anew from their original queued proof.

Computer management consumes this carrier for the current organisation role and
selected-team sharing; stale local role projections cannot grant access. Pairing,
re-pairing, lifecycle changes, binding and command dispatch use the same boundary.
Each command captures only its original stable actor, tenant and UOA proof
references in immutable `human_authority` JSON. A signed daemon poll reads that
exact command, prepares outside effect locks, then rechecks the machine connection
and consumes the receipt under the delivery transaction. An upstream outage leaves
the command pending. Machine custody, cancellation and historical receipts retain
their separate machine authentication.
Bindings also retain an immutable original human reference. A later login cannot
lend its proof to that binding. Consumed revocation requests cancellation of
commands from that exact proof and stops its bound sessions and leases only when
all their source bindings are withdrawn. Another proof on the same machine
retains its work, and command rows and receipts remain available for settlement.

Computer sharing reads eligible people from the fresh selected-team roster,
outside effect locks. Its operation receipt is bound to the exact actor, team and
original proof and expires after thirty seconds measured before the roster read.
The transaction consumes both that target snapshot and the actor's human admission.
The person display cache supplies names only after capability admission; it never
decides whether someone may receive a grant.

Realtime connections retain their own original proof. The application-owned
factory checks it at delivery; the realtime memo never extends a UOA assurance
deadline. The selected team remains the boundary for computer and agent events.

Website chat CRM consent has a separate nullable `crm_identity_uoa_identity`
capture for the exact consenting person. Existing rows have no inferred proof;
the consumer must require renewed consent instead of borrowing a later login.
Welcome translation likewise captures `welcome_publisher_uoa_identity` when its
author changes the welcome; a translation retry cannot borrow a newer publisher login.


Worker run attempts prepare the captured human once from the queued actor's
stable local scope and original custody identifier. The same app-owned admission
factory supplies opaque actor receipts to context readers, model attempts,
stream chunks, tools and computer command creation. Quiet model calls check at
15-second intervals; provider retries await admission before sending input.
No hop extends the factory's absolute authoritative freshness deadline.

A refused original proof defers the queue item for reauthorization. An authority
outage defers it for retry. Neither consumes ordinary failure retry budget or
deletes historical effect receipts. Mailbox delivery checks before materializing
its prompt and consumes the prepared receipt again in the delivery transaction.
Task-set processing preserves pending items and uses its existing authorization
health state. Workflow recovery loads its persisted original execution context;
it does not reconstruct a human from starter identifiers or a current login.
Nonhuman mailbox delivery requires its explicit machine purpose and exact agent
binding; structural workflow service execution is limited to its own installation.


Website-chat CRM consent and welcome publication capture only the exact current
human's stable scope and custody identifier. Changing the welcome captures the
editing person's own proof; removing the widget clears both grants. CRM calls
recheck the original proof before every operation and consume its receipt for
local link publication. Missing legacy consent pauses the queued capture instead
of borrowing a newer login. Cold welcome translations prepare the recorded
publisher and consume the same receipt before caching; existing public copy
remains public product content. Public responder branding uses the endpoint's
product-owned label, exposed as `responder.displayName`, without a human roster.

Standing machine policies prepare the immutable author origin before resolving a candidate and retain that same process-local admission receipt through the binding transaction. Bound policies do not require a local membership projection; the live selected-team decision supplies current authority. Missing or denied original custody refuses the bind without replacing it with a later login.

Agent handoff and app connection offers retain the requesting person's original
prepared actor. They consume that receipt inside the write transaction and use
its canonical organization role. Bound organizations do not require a copied
local membership row; a serialized actor, a replacement login or an expired
receipt cannot authorize the write.

Consumer readiness is acknowledged from the Nessie deployment with
`pnpm uoa:revocations:ready`, using its installed `UOA_REVOCATION_KEYS` keyring,
`UOA_REVOCATION_READY_KEY_ID`, and the one-use
`UOA_REVOCATION_READY_CHALLENGE` supplied by UOA registration. The command also
requires the deployment's normal UOA connection/signing settings. It submits
the domain-bound HMAC and fixed version-one receiver capabilities; it never
prints or sends the delivery secret. A strict matching UOA acknowledgement is
required for success. This machine operation creates no billing entitlement
and enables no organization's SSO policy.
Clients assignment, channel sending and dashboard people use the same app-owned selected-team directory and live person-display resolver. Bound rosters materialize only stable product references and never join local organization membership or profile mirrors. Every sending authorization callback reads the current roster; unavailable names remain nullable display data.

Ticket publication computes its prospective audience from the exact selected-team current roster, read as the original admitted author. Product visibility checks receive only each reader’s verified membership facts and stable reference; they never carry the author’s UOA identity or private admission receipt as another person. Missing original proof pauses the operation; local-mode audiences are restricted to active unbound people in that team.

Ticket reminder cancellation and ticket-trigger settings consume the current request's original admission before board permissions. Bound administrators need no local
membership mirror; another team or an expired receipt remains inaccessible.

Native and browser notifications admit the original proof captured on each receiving
endpoint before every provider attempt, including retries. They check current
endpoint inactivity and registration both before and after remote admission;
one expired endpoint cannot borrow a later login or another endpoint's proof.
Dependency outages release the send claim and defer the same queued notification.
A definitive refusal suppresses that endpoint without pruning another valid one.
Provider failures prune only the exact registration that failed, preserving a
concurrent renewal. Human labels come from the receiving person's bounded
selected-team reader; global local badge totals are withheld from bound delivery.
The source team's product grants and the durable message or knowledge disclosure
basis are checked with that same recipient's canonical entitlement.

Private ticket-work owner authority is a separate process-local narrow grant prepared through the app admission factory before locks and consumed against the passed transaction. It never changes the agent’s effective human. New ticket work captures `ownerOrigin` once; its database trigger also preserves legacy null. Later trigger reauthorization cannot replace that source. Legacy work remains paused on existing reauthorization health until an explicit authorization epoch is recorded.

Configured agent work carries `authorizerOrigin` separately from its effective actor. Ticket work pins that origin in immutable `owner_origin`; a wake cannot borrow an edited trigger or a later login. Its process-local owner grant admits only the selected board/publication purpose and does not turn the agent into its owner. Reminder `authorization_origin` is immutable too: newly captured human origins retain the original proof, explicitly nonhuman reminders retain their machine purpose, and legacy null origins remain pending for repair. Neither migration reconstructs old authority.

Ticket delivery prepares the original authorizer before taking effect locks, then consumes the same grant against the transaction's custody rows. Work wakes, document events, thread events and reminders use the work record's saved origin. Authority outages defer delivery without spending its ordinary retry budget; missing or revoked original grants use the existing reauthorization health state. Private publication staging and continuation consume a separate narrow owner grant, leaving the agent's effective actor unchanged. Source-provider credentials require their own independent authorization.


Context switching reads the target's stable organisation/team bindings first.
A UOA-bound target uses the original access session's current exact-team admission
and product project access; it neither needs nor creates local organisation or team
membership mirrors. The shared session issuer replaces caller-supplied UOA roles
with that live decision. Organisation-wide local-team refresh markers are discarded
when the install or session is UOA-bound.

Ticket reminder cancellation and ticket-trigger settings consume the current request's original admission before board permissions. Bound administrators need no local
membership mirror; another team or an expired receipt remains inaccessible.

Computer-only execution prepares the immutable binding source independently from the agent's general tool identity. All bindings exposed by an attempt must agree on the same original human, organization, selected team and custody reference. Conversation leases carry the creating launch bindings' proof; newer messages cannot replace it. Reminder machine rebinds use the completed creating bindings' saved source. Availability happens before locks and binding/command fences consume the same receipt under their transaction. Missing or mixed origins withhold computer access; an upstream outage preserves work for retry.

Ticket event authors and document editors are projected from the same selected-team roster read as the original configured authorizer. The snapshot is attempt-local, bounded and subject-keyed; profile labels and roles are never written back to product principals. Each page consumes the same absolute-deadline grant, and effect transactions consume it again. Reader permission checks receive only canonical membership facts, not the authorizer's custody or actor carrier. Missing resolver, unreadable roster or a serialized grant cannot select a mirrored profile or local role.


Every newly enqueued run captures its original authority once in `Run.authorizationOrigin`.
The shared enqueue choke point freezes stable person, organization, selected team,
proof-custody and configured machine source references; copied roles and profiles
are excluded. A database trigger prevents replacement, including legacy null.
`authorityCapturePending` distinguishes new work awaiting its first enqueue from
historical work. Bound historical runs without an original source remain paused;
no later login or Continue presser can supply one. Continuations restore the
original source while preserving routing and a separately recorded approver.
Queue retention never removes this source. Reading it is not authorization:
each attempt still prepares and consumes the current original-proof admission.


Approval effect retries re-admit the saved resolver through the application-owned
factory before effects and replace serialized roles with the current decision.
An unavailable or revoked original proof leaves the same durable effect for retry;
a later sign-in cannot replace it. Bound role-gated approval uses the request's
consumed canonical role. Local mode uses its actual active local membership.
Private-work continuations independently prepare the work's immutable owner source
before transactions; the person approving never becomes the work authorizer.


Product ownership foreign keys reference stable `User` principals, alongside each
resource's existing organisation key. They never require an organisation-membership
copy. Agent creation and transfer consume the original request or attempt admission
inside the write transaction; a different owner additionally requires the selected
team's canonical membership snapshot prepared before locks. Ordinary full-client
creation refreshes the same original proof before opening its transaction. A caller
already inside a transaction supplies its prepared source; no network runs under
those locks. Serialized receipts and revoked sources cannot create a private agent
or its home. Local ownership still requires its actual live local membership.

The canonical team membership snapshot is shared by publication, approval delivery
and owner-target checks. It carries bounded membership facts and an opaque original
reader receipt, never another person's tool identity. Local owner presentation reads
only unbound local profiles. Bound owner labels require the current selected-team
response reader; no stored profile can fill a missing label.

Run authority capture also retains the separate original billing origin. Continuing
work restores that payer together with the original tool authorizer, while keeping
the continuation request ID for routing and diagnostics. A later person cannot
replace either original proof or introduce a payer absent from the captured source.

Executor withdrawal checks both direct human proof and a configured machine's
separate original authorizer. Commands from that source are cancelled; a shared
session or conversation namespace remains open while any captured binding still
has valid custody. Withdrawal of its last valid source in a later revocation
batch closes it as well. Machine pairing and unrelated healthy sources survive.

A saved local-model choice is a standing grant rather than captured work: Save
proves its exact sign-in, and each later use admits the owner with one of their
own open sign-ins in the agent's team (`listOpenUoaSignIns`), so the choice
outlives the sign-in that saved it. UOA still decides that proof, and its custody
row is locked and rechecked on consumption; see
[local Ollama agents](local-ollama-agents.md#execution-and-storage).

Saved settings and unattended work use `prepareSavedActorAuthority` with the application's existing admission factory before taking locks. Consumption rechecks the same persisted source and original local custody under the transaction; it cannot adopt another login. A ticket owner's or standing-policy author's saved origin is the exception: once its proof lapses, a live stand-in of the same person, team and token epoch is admitted in its place ([Saved proofs name a person](#saved-proofs-name-a-person)). Bound legacy settings without an original source remain closed. Local legacy settings retain exact organisation and team membership checks. Captures persist stable references only.
