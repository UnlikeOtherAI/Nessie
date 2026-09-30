# API implementation evidence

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
