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

`validateUoaAssurance` performs a fresh authenticated
`POST /org/assurance/validate` for the captured scope. It returns allowed, denied
or unavailable; failures never reuse an allow. `recheckBy` remains an absolute
UOA deadline, capped at sixty seconds from the read, and may not slide forward
without a new authoritative read. UOA's server-owned minimum assurance version
refuses legacy assertions lacking proof; a Nessie setting cannot downgrade it.

Explicit team switching obtains UOA's verified target successor before signing
service-access confirmation with that target proof. Confirmation remains the
ordinary product service-access operation, independent of custom SSO billing.
A lost confirmation response preserves the pending intent so replay recovers the
same upstream successor before any local successor is published.

## Delivery state

The confidential custody and assertion transport are prerequisites. They do not
complete the durable-profile/hierarchy/membership migration, all personal-grant
capture and dispatch rechecks, revocation feed/receiver, or enterprise activation.
The [enterprise plan](../plans/2026-10-17-organisation-enterprise-sso.md) keeps
these release gates explicit. Expired ciphertext retention and family revocation
must be wired into the shared lifecycle before activation.


## Organisation settings and start intents

Nessie exposes live owner/admin status at `GET /api/organizations/current/sso`
and obtains a one-purpose UOA management URL through
`POST /api/organizations/current/sso/management-continuation`. Only UOA's live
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
`invalidateUoaLiveCaches` discards bounded display reuse after an authority event;
it does not turn the cache into an authorization source. The exact-team person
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

## Human work admission

`createUoaHumanAdmission` is owned by each app or worker instance. Its callable
boundary receives exact local organization, selected team and user IDs plus the
original captured `UoaSessionIdentity`. It verifies stable `User.uoaSub` and
organization/team bindings and checks local encrypted custody on every use.
A bounded decision map retains only live role/team decisions and their absolute
upstream deadline, capped at sixty seconds from the start of the authoritative
read. A hop never slides that deadline forward. Expired decisions require a new
UOA assurance and membership read; outages never reuse a prior allow.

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
prepares again outside its locks. Allowed decisions include live organization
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
