# API implementation evidence

## Reproducible isolated database baseline

`api/scripts/provision-team-isolation-test-fixture.ts` pins the current committed
Git revision, replays its immutable SQL files once in lexical order, and records
each exact Prisma migration name, SHA-256 checksum and successful completion.
Uncommitted correction drafts cannot enter that baseline. The helper requires an
exclusively owned fixture's migration login and private signing-key reference;
it creates a new database and five restricted serving/control logins and writes
credentials only to a private file outside the checkout. `--local-identity`
explicitly installs the isolated no-IdP mode for its local-authority positives.
The fresh baseline through core33 completed all migrations, passed closed
catalogue startup and the 54 existing AUTH tests with zero skips. This is fresh
installation evidence; historical seeded-upgrade proof remains separate.

Implementation follows the Astra and Kimix approved plan. The API branch starts
at integrated foundation `7483ce6511e90c980c3def03e2393f186d292539` and consumes
the fixed-control and refresh foundation at
`1d88c486c2e0b727680758c8022f35bbc52ac590`.

The first shared boundary is `@nessie/runtime` `team-admission.ts`. Session,
alternate credential and job admitters resolve only original opaque issuer or
claim proofs through fixed brokers. A strict record names the real team, stable
principal, original authority reference/fence, UOA subject/epoch and expiry.
They query live UOA for that exact original team, then resolve the same proof
again before returning a branded database scope. Revocation, a changed selected
session generation, source revision or lease loss during the network call
refuses admission. A configured job's original grant is independent of a later
interactive selection. Org ownership does not substitute for team membership.

`createTeamSessionAdmitter`, `createTeamCredentialAdmitter` and
`createTeamJobAdmitter` expose `admit(proof)` for database callers and
`authorize(proof)` for an API actor's live role/identity and genuine branded
fixed-control receipt. `withTeamAuthority` installs that result with its scoped
database boundary. `freshTeamAuthority` verifies the same original proof again
and refuses a change in the tuple, principal, issuing authority or fence. Jobs additionally
require a fixed `confirmLiveAuthority` operation which commits the fresh
original control receipt to the exact current dispatch receipt. Mechanical target
receipts carry a service principal and actual external team binding, with no
fabricated human UOA identity. They must never be constructed from a body tuple.

Focused regression task:
`pnpm exec turbo run test:team-isolation --filter=@nessie/runtime`. It covers
same-org owner selection, a team switch and revocation during UOA verification,
configured original-source jobs, lease refusal, membership removal, upstream
outage, alternate credential kinds, malformed records and explicit no-IdP mode.
It also proves that domain entitlement reads do not access durable UOA mirrors,
never union sibling teams, reject a copied admission object, and reject a later
team switch through the original-proof refresh closure. Runtime domain identity
now uses admitted external references rather than the retired Team-to-Project
inverse. Open-channel mentions read a live exact-team roster through fixed
stable-subject projection; disclosure predicates include the exact admitted team.

The standalone and embedded worker share `createWorkerTeamAuthorityRuntime()`.
Its mandatory proof is exactly `{kind: 'job' | 'sweep', receiptId, fence, nonce,
workerBootId, workerBootToken}` with UUID identifiers and 64-character hex secrets.
No owner tuple is accepted in that proof. The fixed AUTH probe resolves the
original source, shared admission verifies that source's live UOA identity,
and fixed dispatch admission consumes the genuine control receipt for the same
claim. `authorizeClaim` returns `TeamAdmission`; `runWithClaimAuthority` installs
both scope and original authority for domain brokers. Mechanical sweeps retain
their real external organisation/team references and a service principal,
without a human UOA identity or org role. The fixed dispatch output is only
boolean success and its persisted expiry cannot exceed source/claim/control expiry.
Actual restricted PostgreSQL broker evidence will be added with the broker
migrations; these admission tests alone do not prove serving-route coverage.

The preadmission broker protocol reuses the private deployment key with a
distinct control purpose, exact compiled operation and canonical SQL JSONB
input digest. Its 27-string frame includes the actual database name/OID,
backend PID/full transaction ID, original identity/authority bindings, a trusted
live UOA organisation role, expiry no later than 30 seconds and a one-use UUID.
`verified_scope()` never accepts it. Private control nonce records and explicit
installed no-IdP mode remain forced-RLS control state. A serving process cannot
choose an operation or sign a frame through a generic pool or signer export.

The API session primitive `createSessionTeamAdmission` now verifies the actual
local HS256 token before creating a fixed `session_probe`, resolves the exact
SID/generation through AUTH, checks live UOA access to that original external
Team and resolves the same original proof again. The token requires a valid
SID, selected generation (`sg`) and subject version (`tv`); missing generations,
extra segments, algorithm substitutions and malformed claims refuse. Role
claims do not supply live authority. The issuer consumes an existing genuine
human-session admission and verifies its Project inside that same real Team;
it no longer creates unscoped session rows or reads identity/membership mirrors.

The focused AUTH task now passes 30 checks with zero skips: 26 actual restricted
PostgreSQL checks and four token-contract checks. Session positives use the
real fixed AUTH role plus a pinned injected UOA response. Selection changes
and SID revocation during the live read invalidate the original proof, and a
same-human organization owner cannot substitute a sibling Team. Runtime build
and focused lint pass. These are admission-primitive proofs; the global request
hook, directory-first login/refresh/switch callers and account profile/settings
relay are still being wired, so this milestone is not serving-route or login
completion.

The UOA relying-party relay now renews only the original subject, epoch and
external organization/team through the pinned confidential issuer endpoint.
`createPersonalSettingsRelay` receives the real deployment encryption ring at
startup. Its own-settings path uses the exact original interactive SID, or the
original human SID retained by an interactive PA job; configured and mechanical
sources cannot choose a different personal account. `readCurrentPersonalSettings`
and `updateCurrentPersonalPreferences` project UOA profile/settings live and
never persist email, display name, locale or preferences in Nessie `User` rows.
Product starred IDs are excluded from the ecosystem settings contract.

`readCurrentTeamNotificationPreferences(userId)` requires that recipient's own
active native/web registration, original SID/generation and coupled encrypted
UOA refresh family. The registration must belong to the exact original Team.
The private AUTH family receipt expires within 20 seconds; successor commit is
a one-use compare-and-swap on the captured family generation and predecessor
hash. It checks the request source, recipient SID and registration before use
and confirms them after the provider await. Both live UOA membership checks
use the recipient's own issuer identity. Missing, switched or revoked recipient
authority returns `null`, which suppresses normal delivery. Cancellation-only
delivery is a separate fixed transport purpose and does not need settings.

The focused AUTH task passes 43 checks with zero skips, including actual
restricted PostgreSQL positives, family/selection/revocation races and a pinned
UOA settings wire fixture. Runtime build and focused lint pass. AUTH210 installs
the fixed purpose receipts and private registration metadata; production
registration mutation, server/worker relay installation and global request/
login/refresh/switch wiring are still outstanding. These primitives do not yet
prove all 114 route families or a deployable backend slice.

The relay additionally refreshes its original author and confirms the consumed
family receipt immediately before submitting UOA settings GET or PATCH, then
confirms them again after the provider await. An actual PostgreSQL fault fixture
revokes the recipient's original SID atomically with successor storage: the
successor remains durably rotated, but no settings request is submitted. The
focused AUTH task now passes 44 checks with zero skips on its dedicated API
fixture. This does not claim production request or registration wiring.

Team creation now has a fixed original-authorizer protocol. An interactive
owner or admin prepares a short-lived, single-use intent before calling UOA.
The verified UOA creation response may bind only its newly created Team, inside
the same external organisation, while retaining the original SID, generation,
stable subject and issuer epoch. An interactive PA job retains its original
human session. This creates a stable directory reference only: no product
project, local UOA membership or session retarget. A changed or revoked original
SID, foreign issuer, substituted tuple or consumed intent refuses the binding.
Platform super-admin lookup returns only the original person's separate flag.

An explicitly installed no-IdP mode creates a named local Team and its creator's
local admin membership. AUTH211 corrects the two immutable core16 class-I
membership predicates: `valid_team_members_references` follows the explicit
Team to its real, non-system, unbound organisation and stable local User;
`valid_organization_members_references` follows its explicit unbound
organisation and local User. Neither invents a content-owner tuple or permits
UOA-bound local memberships. The existing fixed AUTH intent/RLS still controls
writes. Only the two private function definitions and required metadata-column
grants change; the original foundation migration remains immutable.

The focused AUTH task passes 52 checks with zero skips on the dedicated API
PostgreSQL fixture, including both management roles, original-session races,
single-use intent replay, explicit local creation and closed login privileges.
Focused lint passes. The global request, login and refresh callers remain
pending; this milestone proves the creation protocol, not deployed route wiring.

Notification delivery can now request `readCurrentTeamNotificationRecipient`,
which returns only preferences and genuine recipient-specific scope/control
brands. AUTH212 resolves the recipient from the exact consumed registration
receipt, original SID/generation and rotated family. The relay independently
checks that recipient's current UOA membership and organisation role, then
confirms the same original receipt again. The author's role never becomes the
recipient's management permission. Detached scope renewal captures the original
author verifier and the same receipt, so it cannot select another session,
family or registration. It returns no tokens or encrypted credential handles.

The restricted PostgreSQL AUTH task passes 54 checks with zero skips, including
an admin recipient versus an owner author, recipient demotion, copied-brand
refusal and original SID revocation during the recipient's independent role
read. Runtime build and focused lint pass. Callers must enter the returned
recipient scope and pass its control brand to operational alert visibility;
worker delivery integration remains pending.

The private `worker-control-purpose-actions` module accepts the original boot
control, exact current tick, one of the five compiled purposes and a private
supplier that revalidates that same original boot and tick before issuing a new
bounded control. It is not exported by the runtime package. The public runtime
factory owns these values; callers cannot supply a proof or an executor.
DeepSignal comparison computes the deployment-key fingerprint through the fixed
protected signer and submits only its version and fingerprint to AUTH. It never
enumerates or decrypts Team secrets. The other actions refuse until their actual
original-source capture, installed descriptor manifest and pinned public registry
import are available. A successful cadence receipt does not complete those actions.

This module is a wiring prerequisite, with five Turbo typecheck tasks and focused
lint passing. A draft purpose migration additionally passed the 60-check AUTH
task on the fresh ordered fixture, including real sealed-comparison positives,
changed pointers, reused keys, foreign boots, tampered ticks, raw login refusals
and original tick expiry just before the broker. The draft SQL and its complete
purpose proof remain unpublished until the remaining actual actions are implemented;
this prerequisite does not establish backend deployment readiness.

AUTH214 adds `readCurrentTeamProductMetadata(originalControl, {})` for the
Team-admin list presenter. It returns only `id`, `organizationId`, UTC
`createdAt` and `callProvider` from the same original real Team. Supplying a
Team or organisation selector is refused. Serving code cannot select even
`Team.id` directly; labels, hosted profiles and membership remain live UOA data.
The private authority helper verifies the current original session, paired
credential or fenced human job source before and after the fixed projection.

The existing local directory method additionally accepts `own_local_profile`
only for a genuine original human session in the explicitly installed no-IdP
mode. It returns that person's local profile and identity preferences, removing
product `starred` references. Hosted sessions cannot use this as a fallback;
product favorites remain subject to their own Team entitlement.

The published metadata milestone passes 60 AUTH checks with zero skips on the
fresh ordered fixture, including exact output, sibling/probe/input refusal,
selected-generation and original SID retirement, deliberate local profiles and
all five restricted login ACLs. DB typecheck passes all four Turbo tasks and
focused lint passes. This establishes the fixed metadata seam; request, browser
login/refresh/switch and production caller cutover are still required.

Canonical home creation now uses the original real Team's hidden channel-root
Project, protected by a transaction advisory lock. General and random are
seeded once per root; archived defaults stay archived. Personal assistants are
private to the original person within that Team, with a single-owner home,
default thread and explicit owner binding. Global blueprints repeat per Team,
with separate private conversations per person. No system Team is fabricated.
Channel records read product placement without a protected Team join and obtain
hierarchy labels from UOA's live original-Team descriptor.

Agent mailbox rooms stay in their agent's original Team. Default-domain creation,
read, update and retirement use the current original authority; owner and admin
management roles have parity. An externally routable address collision returns
one unavailable-address refusal with no foreign rows or suggested variants.
Custom-domain policy admission is still a separate fixed POLICY dependency.

The combined AUTH and home task passes 67 actual PostgreSQL checks with zero
skips on a fresh ordered fixture through core34, including concurrent roots,
private person/Team separation, unchanged UOA identity storage and restricted
channel includes. Focused lint passes. Broad Team-admin typecheck is currently
blocked by the separate worker-owned executor-logical-tools selector update;
this milestone does not claim complete request or production login wiring.

AUTH215 introduces original-source relying-party cookies. Each private binding
retains the issued hash, exact SID/generation, stable principal/version, real
Team, provider and original UOA tuple. A presented cookie is independently
admitted through AUTH and fresh UOA access before obtaining a twenty-second
private prepare receipt. The application closure retains that receipt; no
browser field supplies a family, SID, Team or receipt. Deliberate no-IdP mode
requires the original local memberships and has no UOA credential mirror.

Rotation takes the same UOA-family then refresh-family locks as credential
retirement. It rechecks the original session and wall-clock receipt expiry
after waiting, then performs the deterministic successor CAS. Concurrent
requests and lost-response retries converge on the active head of that same
original family. A consumed original receipt permits the bounded request to
finish after its predecessor retires. It does not adopt a newer login or Team
selection. Reuse after the sixty-second grace retires only the proved family
and exact original session; an obsolete selected generation grants no such
retirement authority.

The protocol stores only token hashes and scoped encrypted UOA refresh material.
SQL responses contain expiry, replay/depth facts or private receipt metadata;
no plaintext token, family row, ciphertext or hosted profile is projected. All
five login classes are denied direct private-table/helper access. The final
focused cookie proof passes twelve actual PostgreSQL checks with zero skips,
including real held-lock generation and expiry races, live membership removal,
explicit local-mode rotation and closed catalogues. The combined original AUTH,
cookie and canonical-home regression passes 79 actual PostgreSQL checks with
zero skips. The route lifecycle and explicit switch caller cutover remain
required before backend deployment.

## Original organisation access policy

AUTH/POLICY216 installs the existing compiled default rule manifest through the
fixed `ensureOrganizationDefaults(originalControl,{})` operation. Its only
writer is the genuinely admitted original human owner or admin. It keeps the
existing organisation advisory lock and stable seed keys, then checks and locks
that original SID and scope generation before any write. `createdBy` is the
original stable subject, never a saved membership's owner. A first installation
creates all 17 rules; subsequent calls restore only the 11 self-healing keys.
The compiled every-role shorthand becomes explicit owner/admin/member bindings
in durable organisation policy. Removed new-only defaults remain removed.

An ordinary member can sign in before an administrator's first installation:
when the organisation has no active policy of any scope, the evaluator uses
the same compiled baseline without writes or fabricated administrator authority.
An existing Team policy suppresses that new-organisation baseline, while its
private rule rows remain inaccessible from siblings. No serving startup global
reconcile is needed for these defaults.

`getEffectiveOrgPolicy` has the literal `access_decisions` purpose and strict
resource/action arrays. It returns only `baseline` and coarse decisions with
approved approval/review enums. Organisation rule IDs, actor bindings, subjects,
source provenance and Team content never enter that inherited projection. The
fixed broker evaluates fresh original roles, owner/admin parity for allow, deny
and approval, bounded UTC time windows and deny precedence. Unsupported or
malformed conditions refuse. The shared API/assistant evaluator combines this
projection with ordinary RLS reads of `TEAM_POLICY` and `TEAM_BINDING` in exactly
the original Team. Cached role arrays and substituted actor IDs provide no
authority. Its public check/batch signatures are preserved.

The focused proof uses an ordered isolated baseline through core35, AUTH215 and
control310, plus the new216 migration. Ten focused actual PostgreSQL checks
with zero skips cover ordinary-member baseline, sibling policy invisibility,
concurrent owner/admin installation, typed manifests, private Team denies,
owner/admin approval and deny parity, strict conditions, self-healing boundaries,
fresh role/membership loss, copied controls and actor substitution, original SID
generation loss while waiting on the real advisory lock, and all five login
classes' column/function/catalogue restrictions. The combined AUTH and canonical
home task passes 89 checks with zero skips; focused source typecheck and lint
pass. Broader login/refresh/switch
route cutover remains a separate milestone.

### Original-BOOT DeepSignal startup configuration

Immutable correction 308 routes deployment-key comparison through the original
registered BOOT and its current `deepsignal_key_separation` tick. The private
runtime action reads the actual deployment environment. Exact `NESSIE_MODE=local`
and absent app-key bytes use the fixed disabled-configuration operation; hosted
mode or a configured key must prove separation against every current sealed
Team-key pointer. Whitespace around a configured key is refused. Configuration
changes while acquiring fresh original-BOOT authority are refused, and neither
operation accepts a caller-supplied disabled flag or Team selector.

Seven actual restricted PostgreSQL assertions passed without skips, including
exact local-mode and missing-key combinations, configuration changes during an
await, incomplete/stale encrypted attestations, equality with a Team key,
copied/foreign BOOT proofs, altered tick nonce/fence, original tick retirement
and raw metadata denial for all five serving/control logins. Runtime dependency
builds and focused lint passed. This completes the DeepSignal startup branch;
real membership, compiled-descriptor and pinned-registry purpose bodies remain
separate prerequisites for the full backend deployment.

### Ordered POLICY source prerequisite and portable database proof

A fresh lexical replay exposed that immutable POLICY216 grants and invokes the
original claim-source verifier first created by immutable302. Three ordered
corrections preserve both published files: 21530 installs the complete original
source checks with closed missing-metadata refusal; 30130 retires only the exact
registered prerequisite definition before302 creates the final typed verifier;
30230 grants POLICY only private execution and records the final ACL contract.
Existing final verifiers survive this upgrade byte-for-byte. Serving/control
logins gain neither direct helper invocation nor metadata-table access.

Full lexical replay from committed HEAD plus these three exact correction files
passed on a fresh isolated database. The combined API authority, personal
settings, Team creation, refresh cookies, policy, canonical homes, deployment-key
and upgrade proof passed 100 actual PostgreSQL assertions, with zero skips. The
upgrade checks preserve final source bytes/ACLs, prove all five closed catalogues
and reject fabricated raw source controls. The fixture gate now accepts fresh
protected Team-test databases only when all six URLs use that same database and
server with their configured migrator/restricted login prefix; shared databases,
mixed servers, missing credentials and substituted login names refuse before SQL.


## Original process request counters

Immutable control316 replaces serving `RateLimitBucket` access with two fixed
AUTH operations. `countRequestRateLimit(originalBoot,{bucket,keyHash})` uses
only the compiled 29-rule manifest and database time, counts atomically across
replicas, and prunes at most 100 old windows of that same bucket.
`readRequestRateLimitWindows(originalBoot,{})` returns only numeric aggregates
for those fixed current windows. Neither operation accepts limits, clocks,
cutoffs, identities, Team pointers or row IDs. A private NOLOGIN metadata owner
has no product-content grants; a separate private verifier checks the original
BOOT ID, generation, worker digest, token evidence and current deployment using
real elapsed database time before and after waits. Direct serving/control row
reads and private helper execution are refused.

`ApiRequestRateLimitCounter` is a process-owned callable closure with an optional
`readWindows` closure. Both acquire only that process's original BOOT privately;
no serving call receives a BOOT token or generic authority callback.
`createServerContext({requestRateLimitCounter})` wires this one counter through
all route guards. The ordinary test application can inject a test counter and
remains free of BOOT startup. Missing real counter authority returns 503 rather
than fail-open. Pre-authentication lockout logging contains hash metadata and
never fabricates a tenant audit author.

The shared configuration manifest retains every existing default. The real
process must call `assertCompiledApiRateLimits(config.api.rateLimit)` before
serving; a different configured threshold is an explicit cutover blocker until
its exact deployment rule contract has been reviewed. Configuration overrides
must not be ignored silently. Source/HTTP primitives are separately verified;
this prerequisite does not claim the remaining lifecycle, webhook, push,
metadata CLI or global request cutover is production-ready.

A fresh full lexical migration replay, including this exact counter migration,
passed on an exclusively owned fixture. The combined API authority suite passed
111 actual PostgreSQL checks with zero skips, including concurrent replicas,
numeric aggregate visibility, all restricted-login ACLs, exact bucket cleanup,
real HTTP 429/503 responses, and original authority expiry during a row wait.
Focused API typechecking, config/DB typechecking and touched-source lint passed.

## Actual confidential code-login lifecycle

The production `POST /api/auth/session` UOA branch now calls one original-source
service: confidential code exchange, live membership and modeled role, direct
service billing, fixed AUTH stable binding/session issuance, original-Team
admission, canonical product homes, compiled POLICY defaults for fresh management
roles, exact original encrypted refresh family, account-slot cookie and live
`/me`. No User profile, OrganizationMember, TeamMember or ProductAccountLink
mirror supplies authority or receives a hosted identity copy. Ordinary members
can sign in before policy installation without obtaining an administrator role.

The JWT carries the original SID, selection generation, push generation and UOA
subject/epoch. A different selected Team receives independent product roots and
private PA content for the same person. Repeated sign-in creates another SID
without duplicating those roots. Origin and slot validation precede code use;
request Team tuples cannot replace the issuer selection. The JSON response never
contains issuer refresh material. Loss of the original Team during billing, or
retirement of the original SID during settings, prevents returning a successful
sign-in. Unknown live roles and copied exchange DTOs refuse.

Issuer DTO parsing is separated from confidential HTTP exchange and private
issuer-result provenance. The sign-in capability manifest is a pure compiled
value, separate from management request readers. Only the actual confidential
exchange records its short-lived in-memory proof; durable source authority still
comes from the restricted AUTH broker and independent UOA renewal. An ordinary
refresh refuses another organization or Team; an explicit issuer switch must
return its exact requested target. Local passwords are a no-IdP capability only.

The fresh committed316 fixture passed 11 actual PostgreSQL code-login/HTTP
checks and 10 issuer-protocol checks, with zero skips. Together with existing
authority checks this was 132 passing assertions. UOA transport was controlled
at the trusted HTTP seam; the restricted serving/AUTH/POLICY database operations,
cookie family, RLS negatives and Fastify route were real. This proves source and
protocol behavior, not a live external-provider or production deployment.
Touched-source lint, focused issuer-adapter typechecking and the connected
production sign-in service typecheck passed after the canonical shared-selector
prerequisites landed. The 21 focused source/protocol checks were repeated on that
integrated source and passed with zero skips. This focused compile tier does not
stand for the remaining broad API and route-fixture conversion.
The remaining explicit switch route, credential admissions, local bootstrap,
webhook/push sources, metadata purposes/CLIs and broad API fixture conversion
remain required before backend promotion.

## Original refresh, PA presentation and public catalogue policy

AUTH217 adds the fixed `own_session_protocol` projection. It returns only the
provider ID/type belonging to the independently admitted original SID and
generation; a request cannot select a provider, another session or a Team.
`POST /api/auth/refresh` now admits the presented account-slot cookie, obtains
its bounded original prepare receipt, renews its own encrypted UOA family,
builds live `/me`, and consumes the deterministic cookie successor. SID,
selection generation, push generation and Team remain unchanged. Account rate
limits use the admitted stable principal through the actual BOOT-bound counter.
Origin, slot and closed body validation precede credential use. Refusals never
clear an unrelated or successor account cookie.

PA state has one owning service, used by the existing request helper. Its
private room lookup uses the canonical organisation/Team/DM key and verifies
the original owner membership and explicit agent binding. It reads product
Project placement directly and the original UOA Team label live; it never joins
the protected local Team directory or adopts an effective-user tuple.

AUTH219 preserves immutable209 as private versioned history and replaces only
its public fixed exchange-completion bodies. Binding and SID issuance recheck
the original signed control, issuer expiry and stored intent on elapsed database
time after locks and before returning. Expiry rolls back every new reference,
intent or SID. The lock-race test observes both the issuer clock and the real
database clock before releasing its actual held lock, so cross-machine clock
skew cannot turn a pre-expiry unlock into an expiry claim.

POLICY317 exposes `catalog_restrictions` for a bounded batch of reread, active,
published public PLATFORM_DESCRIPTOR IDs. It returns only each requested ID
and its inherited Boolean restriction in the original organisation. Private,
missing, stale and unpublished descriptors share one refusal. The read retains
the original policy source, including an original claimed human lineage;
commands require a fresh original interactive owner or admin. Set/unset locks
and rechecks that original SID/generation after waiting. No serving login gains
raw organisation-lock access. The class-O reference correction derives stable
author attribution from the exact stored row and keeps the immutable enforcer
and reverse-guard JSON projection unchanged. Existing access decisions remain
reachable through their private versioned fixed body.

The initial owned rehearsal used committed6dc, these three correction files and
an explicitly frozen core39 overlay. Its 28 PostgreSQL session/catalogue/expiry
assertions and 11 code-login/HTTP-refresh/PA assertions passed with zero skips.
That rehearsal has now been superseded by a fresh, exclusively owned database
created from committed `bc9cfaad7`, including reviewed integration `ee4d69f46`,
final core39 and the original sweep-control correction. Every migration replayed
once in lexical order with its exact committed checksum; no draft overlay or
ad hoc installation entered this proof.

The complete Turbo authentication task passed 154 assertions with zero failures,
cancellations or skips, and all six build/test tasks succeeded. This includes
real restricted PostgreSQL operations and catalogue checks, canonical Team homes
and private PA reads, confidential code-login and HTTP refresh, plus controlled
issuer protocol tests. HTTP refresh covers concurrent provider waits,
deterministic lost-response retries, wrong slots/Team inputs and retirement
during a settings await; the real rate store has zero errors. Touched-source
lint and focused production-service typechecking pass. The full API graph,
explicit switch/bootstrap and remaining source closures are still required
before backend promotion. Controlled UOA transport is not live-provider proof.


## Original explicit Team switch

AUTH21730 replaces the legacy serving materializer with two fixed original-source
commands. Begin requires the current original bearer and its exact cookie,
retaining SID/generation, subject version, provider, external tuple, original
family generation/predecessor/head and requested target in a private short-lived
receipt. Consume requires that receipt plus the actual independently verified
issuer-binding intent. Shared family locks prevent concurrent switch and
settings/refresh relays from spending one predecessor. Database-clock checks
repeat after actual waits and before returning.

The confidential exchange binding is now one private API service, reused by
code login and explicit switching. Only the actual issuer exchange object carries
its in-memory lifetime proof. Switching additionally retains its genuine original
admission before/after membership and billing awaits; wrong subjects or targets
cannot mint another person's stable reference. Organisation management roles are
closed to owner/admin/member, without promoting a Team lead into organisation
management.

The consumer advances only the same original SID into its target Team, increments
the selection and server-issued native registration generation, retires only its
old refresh family and creates one new target family. Other signed-in SIDs remain
live. The target's product home, PA and live `/me` come from canonical same-Team
factories. Old-generation JWTs/cookies refuse. The existing Team menu and
`expectedTeam` code-recovery doorway use the same service and account-slot guard.
A definitive invalid issuer source retires only that original SID; safe interaction
refusals preserve recovery after the predecessor lease expires. No issuer credential
or private protocol receipt enters a client response.

A fresh, exclusively owned fixture replayed committed e812 plus the explicitly
identified21730 correction in lexical order with exact checksums. The correction
SHA256 was `7f12177c6dba0f2ecb24fbf25ebb1bb8b5eaefe51ea2e02df4380df7e76272c8`.
The complete Turbo authentication task passed169 assertions, zero failures,
cancellations or skips, and all six build/test tasks succeeded. Its15 added
switch assertions include actual Fastify account-slot/refreshed-target positives,
same-SID generation/native-generation change, sibling-session survival, old
JWT/cookie refusal, source and role loss during upstream awaits, wrong subject/
target, code recovery, one-use fences, held-lock natural receipt expiry and all
five closed catalogues. The fixture renews its same genuine original BOOT through
the actual heartbeat before each subtest; it neither extends a signed cap nor
registers another process to conceal expiry. The request store has zero errors.

Touched-source lint and focused production-service/issuer/fixture typechecking
pass. Broad API declaration compilation still reaches unrelated legacy seed/
profile and selector-barrel conversion errors; this focused tier is not a full
API build. The rehearsal explicitly identifies this correction before its commit
and must be repeated on the integrated committed manifest. Controlled UOA
transport remains distinct from a live provider or deployed cutover. Local
bootstrap, alternate credential/source closures, new-Team audit genesis and real
metadata-purpose bodies remain separate backend prerequisites.


### Combined committed switch and Learning-storage baseline

After publishing AUTH21730, own merge `ea7e5f11d` acquired the reviewed
`07073f31b` Learning-storage/runtime prerequisite while preserving all request
and credential drafts. A new exclusively owned fixture replayed only that
committed Git manifest, every immutable SQL migration in lexical order with
its exact checksum; it used no pending correction overlay. The explicit
no-IdP test mode was installed separately by the fixture operator.

The complete uncached Turbo authentication task passed 169 assertions across
six batches (104, 7, 7, 4, 11 and 36), zero failures, cancellations or skips,
and six successful build/test tasks. All five restricted catalogue checks
remain closed. The actual HTTP code-login, original cookie refresh and explicit
same-SID Team switch ran against restricted PostgreSQL with the actual
compiled BOOT counter. Provider transport was controlled; this proof does not
claim a full API declaration build, live UOA flow or backend promotion. The
new-Team audit producer, local bootstrap and remaining source/metadata-purpose
closures are still outstanding.

## Original new-Team audit genesis

Correction 319 installs a v2 audit anchor only for the actual fixed AUTH209/219
or AUTH211 canonical Team INSERT. The same transaction captures an immutable private
receipt naming that new UUID, original org/external tuple, actual control nonce,
source digest, original creation intent/fence and backend/xid. A private
receipt-only installer derives the separate new-Team genesis digest and consumes
the receipt once. Its existing NOLOGIN AUTH broker owns no new content read or
write privilege; the new anchor grant is INSERT only under the exact original
unconsumed receipt. The verifier reads only the narrow creation metadata.

Original AUTH211 human creation takes its retained SID row lock. PostgreSQL applies
UPDATE USING to FOR SHARE, so the fixed intent has a lock-only session policy
with `WITH CHECK(false)`; it cannot modify a session. Fresh source/DB-clock
checks run after waits and an initially deferred constraint trigger confirms
the actual original AUTH209 binding or consumed AUTH211 intent again at commit. A legacy
conflict, imported/offline row or unsupported insert creates no receipt/anchor,
and cannot borrow a new-Team namespace to initialize historical audit.

An exclusively owned fresh fixture replayed committed 228961f9a plus only the explicit
owned 319 correction in lexical order with exact checksums. Its final SQL SHA256
was `2477e46262b478cf7484296307bbcaa9f0c76c5351ba6be397467d88fc5043e9`.
The full Turbo AUTH task passed 181 assertions, zero failures, cancellations or
skips, and all six tasks succeeded. Twelve new assertions prove genuine exchange
and admin/local creation, real restricted first/linked v2 appends, parallel
conflict reuse, independent sibling chains, historical/import refusal,
actual held-SID natural expiry/retirement rollback, expiry between SQL return
and the actual COMMIT, immutable receipts and all five closed catalogues/raw
denials. The test source compiler and focused lint pass.

The proof uses a controlled upstream authority and actual restricted PostgreSQL;
it is not live SSO, a full API declaration build or backend promotion. New
no-IdP installation itself remains in 218/318, distinct from AUTH211 creation by an
already authenticated local administrator. Original request/credential routes
and real metadata-purpose bodies still gate the complete backend cutover.

### Committed genesis and reviewed connector baseline

Own merge `657b790f6` acquired the reviewed `b1cc57150` original-switch and
`e5fdee4bf` connector source prerequisites while preserving pending credential
and request drafts. A fresh exclusively owned fixture then replayed only that
committed Git migration manifest, in lexical order with exact checksums. It
used no SQL correction overlay or diagnostic import. Explicit isolated no-IdP
mode was installed by the fixture operator after replay.

The complete Turbo authentication task passed 181 assertions across six batches
(116, 7, 7, 4, 11 and 36), with zero failures, cancellations or skips and six
successful tasks. This confirms the actual new-Team genesis and original
code-login, refresh and switch proofs on the reviewed committed baseline. It
does not establish live-provider, full API declaration or backend deployment
proof. First no-IdP bootstrap, alternate request/credential sources and real
metadata-purpose closures remain separate prerequisites.

## Original local-installation readiness producer

AUTH218 and control318 separate a genuinely empty no-IdP installation from
historical Team ownership. The actual offline preparation command verifies its
distinct migration login and exact local/no-provider configuration, locks every
registered public table, and refuses any retained identity, structure, content,
queue, credential, deployment history or retired share. Only the three bundled
MCP descriptors, six fixed product definitions and untouched push-generation
zero are allowed: their complete expected row hashes and named
immutable producer/correction checksums must match. Arbitrary platform flags or
hex provenance cannot qualify another row. The private readiness receipt is
signed against the original deployment/key and exact protected catalogue.

The same inventory locks and checks the private catalogue. Every original
human, session, family, credential, source, job, sweep, runner or audit receipt
must be absent. Fixed installation/signing metadata and live deployment BOOTs
remain metadata-only exceptions. The two immutable dispatch register/heartbeat
producers can leave their private nonce records; generic control digests cannot
prove a BOOT source. Control318 separately captures an actual verified original
BOOT preparation frame, wire digest, nonce and backend/xid. Its deferred commit
guard checks the same source and DB clock. Only that exact receipt can account
for an AUTH preparation nonce in the offline inventory. No raw metadata or
signer is exposed to a serving login.

The genuine process runtime owns a zero-input setup-state closure. It privately
renews that same original BOOT, asks the fixed AUTH purpose for a hash-only
15-minute challenge, and retains the opaque token only in local startup. Source
checks run after advisory/receipt lock waits and at the actual COMMIT. A copied
runtime, changed deployment/provider configuration, expired admission, retired
issuing BOOT or another process adopting its token hash is refused. Returning a
Date clone cannot extend the private challenge lifetime. Server context no
longer uses an unscoped User count or creates a bootstrap token on import.

This tranche supplies preparation and issuance only. First-owner consumption,
distinct bootstrap audit genesis and local password login remain connected
cutover prerequisites. Existing or historical local identity cannot be selected
by earliest membership, adopted from an ownership receipt or reconstructed by
deleting records. The producer is machine-only; its doorway remains the existing
local startup setup URL, to be wired by the actual process composition.

An exclusively owned fresh fixture replayed committed `80a2db54c` plus only
the explicit AUTH218/control318 corrections, in lexical order with exact
migration checksums. Final SQL SHA256 values were
`e68e76e84f8ed844d5082bab322c76ff44a329c02ef13a2f09d8661e9c73e51e`
and `79887818577f7cd476be2caccd26af333bd41505e6c9e6d0114174d0240f8a24`.
The uncached Turbo AUTH task passed 196 assertions across seven batches
(15, 116, 7, 7, 4, 11 and 36), with zero failures, cancellations or skips
and six successful build/test tasks. The new suite runs first on a pristine
fixture; setup evidence cannot be rearmed by removing earlier test rows.

The actual preparation CLI, complete public/private inventory, immutable seed
history/metadata tampering, held-lock DB-clock expiry, expiry between SQL return
and actual COMMIT, copied/source-retired BOOTs, signed readiness drift and all
five restricted catalogue/raw-access denials are covered. Focused lint and the
production-source/fixture compiler pass. This is an explicit correction rehearsal
and must be repeated after committed integration; it does not establish a full
API declaration build, live provider flow, first-owner consumption or deployment.

The preparation checkpoint was then merged with reviewed integration
`7e16acba5` as `9e4fe4602`. A second exclusively owned database replayed the
complete committed lexical migration history and exact checksums, with no SQL
overlays. The Turbo AUTH task again passed all 196 assertions across the same
seven batches, with zero failures, cancellations or skips and six successful
tasks. This verifies the committed preparation, original session, cookie and
explicit Team-switch contracts together with the reviewed credential-variable
qualification and provider continuations. It does not extend the preparation
checkpoint to first-owner consumption, local password login, live providers or
backend deployment. Original issuing BOOT, complete post-seal origin mutation
guards, the setup request counter and distinct bootstrap-only audit genesis
remain connected first-owner prerequisites.

## Original Agent and Voice credential admission

AUTH213 captures the real issuing human session and scope generation in the
same restricted INSERT that creates an Agent or Voice credential. The private
binding also retains the original product Project, hash-only presented token,
issuer epoch and, for Voice, the actual device identity. Historical bindings
without this source remain sealed. Voice installation identity is a separate
subject-owned class-I record; it does not acquire a fabricated Team column.

The fixed `inspectCredential` purposes are `admit_presented`, `own_credential`
and `own_voice_provisioning_device`. Presented admission accepts only the
credential's token hash and exact Agent/Voice issuer. Its result passes through
genuine runtime Team admission and independently fresh UOA membership before
and after the original source lookup. The own-credential DTO contains the
exact real Team, product Project, expiry and capability fields, but no token
hash, identity profile or session-family material. Voice's server-issued
selection generation is retained. Provisioning resolves only one requested
active device identity for the same independently admitted original human/org;
no device labels, activity, foreign ownership or list is returned.

Forward migration `20260930170036_original_credential_lineage` retains the
qualified verifier installed by immutable `170035` and adds the same captured
original-SID/generation check to its Agent/Voice branches. Other source
branches delegate to that unchanged verifier. Subject epoch, original session
revocation, selection generation, exact external binding, Project/device pins
and database-clock expiry are all required; a live replacement session cannot
adopt a credential. Explicit no-IdP mode uses only its actual local source and
local memberships, never a fallback for a UOA-bound identity.

The credential producers and shared admission source pass focused lint and the
production-source/fixture compiler. A fresh exclusively owned lexical replay
of the committed baseline plus explicit AUTH213/170036 corrections passed all
nine focused actual PostgreSQL assertions, without skips or cancellations.
These include both genuine credentials, local-mode positives, sibling-Team
content denial for an org admin, original retirement during fresh issuer IO,
natural source expiry, device/provenance changes and admission expiry while
blocked behind an observed original-source table lock. All five restricted
logins deny raw identity/binding/helper access and pass their closed catalogue.

This checkpoint implements credential admission and initial credential capture.
It does not complete native enrollment or mid-call rotation, whose legacy
lifecycle still requires its own fixed original-source operations, or install
the remaining request-hook/source closures. First-owner consumption, local
password login, live-provider and backend deployment evidence remain separate.

The complete Turbo AUTH task then passed 205 assertions across seven batches
(15, 125, 7, 7, 4, 11 and 36), with zero failures, cancellations or skips
and six successful tasks. That fresh owned fixture replayed the exact committed
baseline plus only these two explicit source corrections, in lexical order
with exact checksums. Final SQL SHA256 values are
`7d7eaa0f5e4b7649ecd52c46b0614ba94b66260ec5ba1ae3889551b3b00f3c6a`
for AUTH213 and
`200862e9a802d6cf6f00922db9138a2e761f34451215fb1e72cb36007c6eaee2`
for the forward qualification. This is a source-correction rehearsal;
the committed-only replay remains required after publication/integration.

Published AUTH213/170036 (`9d6d3c6a8`) was then combined with reviewed
integration `083164852` as `e7b0299fc`. A new exclusively owned fixture replayed
that complete committed migration history and exact checksums, including the
reviewed historical/worker prerequisites, without SQL overlays. Its uncached
Turbo AUTH task passed the same 205 assertions across all seven batches,
with zero failures, cancellations or skips and six successful tasks.
This establishes the committed credential/session/cookie/switch and
preparation source tier. It does not extend the checkpoint to native
enrollment/rotation, first-owner consumption, local password login or backend
deployment. Pending request/source continuation edits remain separate.

## Original first-owner consumption and startup phases

Corrections `20260930132000`, `132005` and `132010` complete the
actual new no-IdP first-owner producer. Their authority and existing setup
doorway are specified in [original local installation authority](../../standards/local-bootstrap-authority.md).
The runtime accepts only its genuinely registered original process. Setup
holds DeepSignal, embedded worker and maintenance; actual offline installation
mode and the fixed native phase/state purposes govern activation. Neither
environment flags nor local User counts provide installed-state evidence.

The private source ledger captures only actual BOOT registration/heartbeat and
the three compiled setup IP counter mutations, with exact nonce, frame,
backend/xid and original BOOT metadata. Complete public/private origin guards
serialize every unsupported mutation with readiness and permanently invalidate
committed drift. Rollback cannot rearm the seal. AUTH receives no inventory or
product-history SELECT grant.

First-owner consumption locks the exact issuing BOOT and opaque challenge,
keeps its one-use original nonce and rechecks native expiry after waits and at
COMMIT. Six literal same-CACHE1 sequence ALTERs preserve their owner, ACLs,
values and OWNED BY dependencies while serializing allocation through consume
COMMIT. Actual restricted INSERTs create three immutable birth receipts, the
original SID/generation zero and a distinct bootstrap-only audit genesis.
Existing Team or historical ownership/genesis cannot enter this path.

The genuine human continuation creates the canonical same-Team root, compiled
organization policy defaults and private Personal Assistant, then issues the
real JWT, AUTH215 cookie and admitted `/me`. Fastify's callback hook installs
the retained original authority across the route continuation. Repeated
authentication retains the same JWT/SID/generation and independently refreshes
its source; a legacy revocation-cache verdict grants nothing. The dead global
session broadcast is removed from logout and session-security routes. Native
revocation remains required for effects and realtime delivery.

Completed installation checks retain actual consumed challenge, three births
and distinct genesis as immutable evidence. Old issuing BOOT, SID or signer
retirement does not undo a committed install. Each new process independently
proves its own current BOOT. The private zero-input operational Boolean is
AUTH/DESCRIPTOR-owner only, exposes no IDs/counts/content, and never grants
product access or a descriptor tick.

Fresh exclusively owned lexical fixtures on committed `c61ee8a25` plus exactly
these three explicit corrections passed all five Turbo source profiles: owner
HTTP/source/lifetime 11, sequence race 3, unsupported origin 4, original BOOT 3
and installation mode/source 6. They have zero failures, cancellations or
skips. The owner profile observes both sequence lock orders, source expiry
before and after actual birth at COMMIT, all five restricted catalogues,
real cookie/refresh/private home and old-SID bearer refusal. Signing-key
retirement is verified through a new genuine process, preserving the immutable
per-process signer cache. The process-control target passes 13 tests, including
actual startup/counter/drain behavior and six source-only boot checks;
the narrow logout bookkeeping test passes one pure assertion.

The first full AUTH regression exposed a real deadlock: an irreversibly refused
setup seal still held initialization coordination around unrelated SID/source
writers. The correction retires only that refused setup coordination and retains
the immutable seal, source locks and native commit checks. A new actual counter
test proves unrelated writers complete behind an observed initialization lock
after permanent refusal. On a separate fresh corrected fixture, the full Turbo
AUTH task passes all 205 assertions (15, 125, 7, 7, 4, 11 and 36), with zero
failures, cancellations or skips. The original held-SID expiry regression now
returns its genuine authorization refusal without effects or a deadlock waiver.

The runtime dependency typecheck passes all five tasks; focused lint and the
connected auth/controller/source and fixture compiler pass. The full API
declaration attempt passes its 34 dependency tasks and still refuses older
canonical Team, profile, provider and recovery route contracts. This checkpoint
does not prove full index/embedded worker/provider startup, native enrollment
or rotation, local-password/session management cutover, configured-source
producers or backend deployment. The subsequent committed-only mandatory
five-profile CI runner remains required. The bounded
[configured-source producer map](configured-source-producer-map.md) identifies
the seventeen production families still requiring original capture wiring;
the native fixtures do not substitute for those producer flows.

Exact correction SQL SHA256 values are
`33a7cb6f35d80ecbd0a2b67397b38d799472a6630eadf51abf5c7082db9c4b1c`,
`258479f3043e8747fdf85e12a721bf5ef3f69ea903d33f08ff490073dfa72408` and
`d53d37f88116264e8faeaf69179400b032fcd5310df5c84fb5f3bf0a4a4c74fc`
respectively. These are explicit source-rehearsal checks, not a committed-only
or deployed-backend claim.

### October 1 canonical source checkpoint

The [source checkpoint](api-checkpoint-2026-10-01.md) closes the already-started
canonical Team, live-directory message presentation, retained provider-use,
recovery metadata and retired sign-in mutation graph. Its focused strict
source/test compiler passes 35 Turbo tasks and edited TypeScript lint passes
127 files. The full API compiler still fails with nine diagnostics in the four
unchanged, frozen recipient-writer files recorded there; no new recipient
producer or unsafe selector replacement is supplied.
Two touched legacy files also remain over the 500-line standard: `agents.ts`
(1120 lines) and `message-create.ts` (595 lines). Focused lint does not resolve
those architecture requirements, and no new refactor starts under the freeze.

The final bounded Voice/message diagnostic passes 18 of 29 assertions, with
11 failures and no skips or cancellations. Mint reaches bearer authorization
and strict own-credential parsing, then the exact credential comparison refuses
with `AUTHORITY_REVOKED`; the differing field is unknown. HTTP refresh and
rotation positives therefore remain unproved. The separate standard-Channel
INSERT still refuses with native23514. All five restricted catalogue checks
pass after the diagnostic, every child/pool is closed and no other fixture
connections remain.

AUTH323's three SQL migrations remain uncommitted drafts, with exact source
dependencies and protected external preservation described in the checkpoint.
Compiled Voice adapters and additive DTO fields are source-only: they do not
deliver enrollment/renewal, local password re-entry, unavailable settings or
recipient delivery. No further repair or native cohort starts at this
checkpoint, and no backend deployment is claimed.


## Original Voice producer and UTC projection checkpoint (2026-10-01)

AUTH32300 captures a one-use renewal intent from the genuinely presented old
Voice credential. AUTH32310 consumes it only inside its independently renewed
original human SID/generation transaction, with original device/source locks,
locked credential replacement and a deferred database-clock commit guard.
AUTH32320 supplies fixed own-device registration/read/revoke, a serialized six
slot cap, the mandatory stable Organization/User reference correction and
original provisioning locks. The private verifier gains only EXECUTE on the
existing `require_team_scope()` function; no serving or content grant changes.

The native admission failure was an offsetless UTC timestamp in AUTH213's own
Agent/Voice projection, preserved under the AUTH215 name
`auth_inspect_original_scoped_credential(jsonb)`. AUTH32325 changes only its two
expiry serializers to `AT TIME ZONE 'UTC'`; all source, epoch, expiry and revocation
predicates remain identical. Actual installation compared every non-body
`pg_proc` attribute, including owner/ACL, before and after and passed all five
restricted catalogue guards. The initial wrong-wrapper refusal is retained.

The bounded protected PostgreSQL cohort passed 37/37 assertions, zero failures,
cancellations or skips, with 35 successful Turbo tasks. It includes both Agent
and Voice native-expiry equality, real UOA/local admission, sibling and
same-person replacement-session refusals, held source/device revocation, one
concurrent CAS winner, database-clock expiry at commit, and actual HTTP
enrollment and native renewal with genuine BOOT counters. All five catalogue
guards passed before and after; every child/pool closed and zero other fixture
connections remained. This was the existing owned diagnostic fixture plus
explicit producer drafts, not a fresh committed-only lexical proof.

The full API still has nine notification source diagnostics at this checkpoint;
the original-author metadata intent/registered-recipient flow is being connected.
The independent standard-Channel `23514` fixture failure remains recorded and
unwaived. A full fresh committed replay and app/release gates still follow.
No new mobile binary or native-receiver runtime verification is claimed.

## Notification API source checkpoint (2026-10-01)

The full connected API build and typecheck pass 70/70 Turbo tasks, first with
16 cached and the remaining real dependencies rebuilt. The final unchanged
source tree rerun passes 70/70 with 68 cached and both API checks rebuilt.
Edited source and
genuine regression fixtures pass focused ESLint with zero warnings. All nine
notification compiler diagnostics are resolved without a local membership
fallback or an author write into another person's private alerts.

Messages and mandatory announcements atomically prepare fixed recipient
intents with their parent mutation. Tasks and published knowledge use their
fixed parent-ID intents. Prepared IDs describe queued metadata, and the author
does not emit `alert.created` for them. Invitations persist only stable UOA
references in the original human's selected Team; labels come from verified
bounded memory. Post-grant knowledge sharing enters the sealed independently
renewed recipient transaction and consumes its native commit gate before effect.

Web/native enrollment binds its actual row in that original transaction.
Unregister and cap eviction call fixed own retirement rather than serving
global generation writes or duplicated deletes. JWT `pv` comes from the native
original session protocol and is checked before native registration. The source
therefore requires the pending native 090000/090005 correction, including its
three-field protocol and real recipient materialization. Without those purposes
it fails closed; this checkpoint is not endpoint, transfer or delivery proof.

Catalogue fingerprint repair (2026-10-01, kimix): the six drafts installed but
the closed catalogue refused every native positive setup because the two
helpers introduced by `ALTER FUNCTION ... RENAME TO` —
`security.queue_source_before_notification_intents(jsonb)` in 090001 and
`security.auth_directory_before_notification_generation(jsonb)` in 090005 —
were never re-attested: the drafts only renamed the
`security.protected_catalogue` row, leaving the pre-rename definition digest
and pre-revoke privilege digest, and the compiler's registry pass collects
only `CREATE FUNCTION` names. `compile-notification-intents.py` now lists both
renamed helpers explicitly, so the same `INSERT ... ON CONFLICT DO UPDATE`
attestation refreshes their digests after the final rename/ACL mutations. The
two affected drafts were regenerated; the other four are byte-identical. All
five native catalogue guards and closed-world definitions are unchanged. This
is a source repair only: per the verification freeze no native catalogue run,
fixture or deployment was executed, and runtime success remains unproven.

Agents now compose five cohesive route groups. A source comparison confirms
all seventeen original route bodies occur exactly once. Inference attribution
and message-send replay own small services; `message-create.ts` is 498 lines.
The two previous file-size review requirements are resolved.

The bounded native Channel diagnostic proved its canonical reference predicate
true and captured only `23514`, static `channels_standard_slug_required` and
`ExecConstraints`. The legacy sender fixture omitted a slug. It now derives the
label/slug through the existing production validation function; no SQL guard
or content authority changed. Both native diagnostics passed all five catalogue
checks and drained all pools with zero other connections. The corrected sender,
own-invitation and directory regressions are written but have not yet had their
new native run. Earlier failing fixtures remain preserved in private logs.

The four changed invitation, directory-refresh, original-session-protocol and
sender fixtures also pass their strict test-source compiler: 7/7 Turbo tasks,
with the actual focused API compiler executed and six dependency checks reused.
This uses an ignored diagnostic configuration through the existing scoped
compiler task; its package script was restored byte for byte afterward. No
database child or pool ran, so this adds source validation rather than native
regression evidence.

Fresh committed-only Voice/authentication proofs, native notification producer
and endpoint lifecycle tests, the complete local app and release gates still
follow. No backend deployment or new mobile binary is claimed.
