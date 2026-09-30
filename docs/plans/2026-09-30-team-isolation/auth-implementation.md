# Fixed authentication and original-source implementation

This is an implementation milestone under the approved isolation contracts,
not a deployment or full API-flow verification claim.

`20260930120000` verifies the separate 27-field control frame after BEGIN.
The signature binds the exact compiled operation, canonical SQL JSONB input
digest, deployment audience/key, actual database name/OID, backend PID, full
transaction ID, original subject/binding/fence, bounded expiry and one-use
nonce. A consumed nonce authorizes only that fixed transaction and operation.
`current_control()` additionally checks the private consumed receipt. Reusing
a GUC after commit, rollback or another backend provides no authority. A
control assertion cannot become a team-data assertion. The signing key remains
behind the database package's private executor; no public signer or SQL pool
is added.

Installed authentication mode is private state, false by default. Only the
offline installer may call `install_authentication_mode(boolean)`, derived from
the deliberate local configuration with no SSO/UOA provider. No request flag
enables local credentials or local profile authority on a hosted installation.

`20260930120100` captures immutable session and alternate-credential UOA epoch
and binding metadata independently of mutable account links. Private source
grants retain the exact original team, authorizer, issuing authority and source
generation. `capture_queue_source_authority()` takes no tuple input: it derives
the current verified team assertion and returns only the source ID, kind,
fence and authorizer ID for atomic queue insertion in the same transaction.
Job and sweep continuations reuse their original grant. Interactive grants
stop on selected-team/generation change; configured grants retain their original
team and additionally require the current original source generation and active
state. Mechanical grants require the compiled selector's current target,
revision, owner and worker lease, with no fabricated human UOA identity.

`source_authority_record(id,fence)` is callable only by the private dispatch
owner. It returns the validated original scalar authority and, solely for the
installed local mode, exact current local organization/team roles. Hosted
roles remain null and are checked through fresh UOA admission. Local role
reads are metadata-only private verifier operations, unavailable to serving
or LOGIN-inherited control roles.

`20260930120200` exposes fixed original session inspection, exact own-session
revocation and the strict opaque job/sweep receipt probe. Every probe requires
the original SID and generation; unresolved legacy bindings deny. The claim
probe accepts only kind, receipt ID, fence, nonce, worker boot ID and secret
boot token. The dependent dispatch helper validates those receipts. No owner
tuple from the caller becomes authority, and absent dependent helpers deny.

The actual PostgreSQL suite runs through
`pnpm exec turbo run test:team-isolation-auth --filter=@nessie/api --concurrency=1`
against separately provisioned restricted serving logins. Ten checks passed
with zero skips for catalogue/role closure, genuine fixed RPC metadata,
one-use nonce, input/purpose/expiry tampering, backend/transaction replay,
control-to-content substitution, atomic interactive source capture and its
team-switch invalidation, exact session revocation, and closed claim probes.
Configured-source lifecycle, live dispatch receipts, the remaining broker
operations and user-facing route flows still require their dependent tranches
and dedicated verification.

Shared executor access now requires the current admitted team and original
human before any creator, owner, project or sharing permission is considered.
Sharing candidates and policy-author names come from the live team directory;
hosted identity and membership delegates are not used. Three focused boundary
checks passed through Turbo, including an organization owner guessing a sibling
team and attempts to borrow another human's authority.

Worker maintenance helpers accept one exact leased target for executor status
and conversation leases, cloud browser sessions or personal grants, stale
control claims, retired agent browsers, communications replies, Gmail and
mailbox actions, settled reservations and DeepWater runs. Production mechanical
continuations supply that target inside the original fresh claim authority.
The existing no-target form is restricted by the ordinary admitted team and
remains available to explicit within-team calls. Browser personal-grant expiry
does not discover sessions; session expiry does not expire unrelated grants.

`20260930120300` freezes seventeen structural source projections. Only private
NOLOGIN verifier functions read their canonical owner, active state, generation,
source envelope and scalar authorizer reference. Their kind/table switch has
no caller-selected SQL or content projection. `20260930120400` captures one
configured source through the original signed authority and atomically replaces
only its source reference/fence under a private nonce, backend and transaction
permit. Existing source permission checks still precede capture. A generation
change refuses a stale capture; retries at the same generation are idempotent.
The shared `captureConfiguredSourceAuthority(kind,id,generation)` accepts no
principal or organization/team tuple. Job and sweep capture requires the
dependent private dispatch metadata helper; its absence refuses.

The restricted PostgreSQL suite now passes thirteen tests with zero skips.
Configured-source positives and adversarial checks cover sibling-team guesses
by the same human organization owner, exact source generation, immutable
envelope writes, idempotent retries, original-team retention after a selection
change, source disconnect/resume invalidation and original SID revocation.
Each of the seventeen compiled projection branches resolves against the real
schema. Child snapshots and configured own-terminal precommit proofs remain
dependent work and are not covered by this milestone's positive claim tests.

`20260930120500` installs the mandatory trigger-only predicate for all eight
immutable child snapshots. It checks the exact current original grant, canonical
owner and subject epoch before checking typed workflow, mailbox and delivery
parents. Mechanical grants cannot create generative children. A configured
source's terminal precommit exception cannot authorize a new child. Metadata
reads are confined to private NOLOGIN functions and approved scalar columns.
The reference guard may call the fixed no-argument queue capture helper;
snapshot derivation in the core BEFORE INSERT trigger is a separate prerequisite.

`20260930120600` reuses one interactive source envelope per exact original
session or credential, fence, subject version, canonical team and UOA epoch.
Every call validates the live original binding, waits on a private transaction
lock and validates again. The stored expiry remains equal to the binding expiry.
No selection change, revoked issuer or mechanical target can adopt this path.
The restricted PostgreSQL suite passes fourteen tests with zero skips, including
concurrent capture and a workflow/environment child plus same-transaction launch
using the same frozen source. Broker-supplied snapshots refuse fabricated grants;
the runtime cannot invoke the private predicate directly.

`20260930120700` supplies fixed conjunctions for the six API mechanical graph
kinds. The dispatch compiler must invoke `api_mechanical_row_permitted` after
the structural path, and `api_mechanical_update_permitted` after the exact
write-column check. Missing or NULL results deny. Only the private dispatch
owner can invoke them. The temporary-login path validates its strict card
grant reference and exact run, agent, thread and recipient; status changes
are closed expiry/cancellation/release transitions. Every insert stays closed
until its literal notice, task-event or code-grant shape has its own predicate.
The executable API graphs are in `worker/src/sweeps/mechanical-graphs.json`;
source closure validates all actual table/column names. Positive target-claim
and provider delivery proof still depend on the dispatch graph migration.
# Live current-Team directory

Migration `20260930120800` exposes only fixed directory purposes under the
original fresh session, credential or claimed source. UOA roster subjects map
to stable local references; new reference rows carry no profile, email,
password, avatar, preference or membership mirror. Session probes cannot use
the directory. Selection changes and revoked authority refuse the original
operation.

`readCurrentTeamDirectory` projects live roster names, email where UOA returns
it, and closed Team roles. An omitted organisation role stays null. A missing
display name does not remove a member from the roster. `readCurrentTeamDescriptor`
reads the exact original UOA Team label and validates both external IDs; it
does not enumerate sibling product resources. The explicit installed no-IdP
mode uses the fixed local directory projection and limits profiles and roles
to current-Team members with active local org membership. No hosted local
profile fallback exists. The restricted PostgreSQL suite now passes 18 tests
with zero skips, including same-human/org-owner sibling roster exclusion.

## Directory-first scoped sessions

Migration `20260930120900` binds a verified UOA exchange to stable subject,
organisation and real Team references before any product content is inserted.
The fixed broker accepts only the original issuer proof and exact external
pair; it stores no UOA label, profile or membership mirror. A one-use intent
then creates the SID, selected canonical pair, generation zero and immutable
original issuer binding. The broker has no Project, Channel or Agent DML.

Product roots must be seeded by the first ordinary admitted request under its
normal exact-Team assertion and per-Team transaction lock. A crash between
binding and seeding leaves a valid directory binding that the next admitted
request can complete. Existing-session refresh and selection CAS are separate
operations; creating a new SID does not substitute for invalidating a switched
session's generation.

The restricted PostgreSQL task passes 20 checks with zero skips. New positives
create two different real Teams for one subject in the same organisation, with
no root or membership rows from the broker. Reusing an intent, substituting its
team or adding caller-owned scope fields refuses. This proves broker bootstrap,
not complete login, serving-route or production coverage.

Fresh admission accepts only UOA's modeled current organisation and selected-Team
roles: owner, admin and member. The legacy lead value maps to admin. A missing or
unknown organisation role, or an unknown selected-Team role, refuses admission;
an omitted Team role cannot elevate the caller. Unrelated sibling role labels
do not affect the exact selected Team. This applies on every original-source
refresh rather than only at the initial code exchange.
