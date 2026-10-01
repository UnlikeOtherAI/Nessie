# Database foundation proof log

This evidence belongs to the [database foundation integration contract](foundation-implementation.md).
Each checkpoint states its verified scope and remaining limits. It does not
replace the current implementation or production promotion gate.

## Evidence and remaining foundation coverage

The dedicated disposable database
`nessie_team_isolation_db_0930_6d1580b1` was migrated and installed using its
separate fixture migration credential. All five dedicated serving connections
passed role checks; actual runtime flags were false for superuser, BYPASSRLS
and CREATEROLE. No shared login, `nessie_shared` or production database was
changed. The worktree generated its own Prisma client6.19.3.

Focused actual tests passed42/42 with zero skips through strict uncached Turbo with `DATABASE_URL` and
all fixed proof/fixture env names, concurrency1. They verify positive scoped
Prisma/native results, missing/forged context, FORCE coverage, sealed/sibling
denial, role/key/control denial, pool1 replay and concurrency, raw/lazy/nested
queries, overloads and committed session selection changes. V2 audit tests
verify independent anchors/chains. Follow-up lifetime tests prove expired
Prisma/native outer callbacks roll back writes, native callbacks cannot move
to another or missing admission, and explicit renewal calls the original
authority outside ALS while rejecting changed tuple/principal/version/fence.
All four control classes pass actual catalogue checks while direct content
and signing-key reads fail. An unregistered callable function in another
schema makes a fresh native serving pool fail startup. The fixed executor's
SQL operations await the API broker migration and have not yet been claimed
as verified by these tests.
The same idempotency key independently inserts A and B jobs and both event
journals, with only exact-team retries suppressed. Actual FK tests reject a
sibling project and prove own cascades roll back while a sealed historical
dependent exists, preserving both active and historical rows.
The source-generation test preserves scheduler bookkeeping, advances only
reviewed config/pause fields and rejects arbitrary generation and original
authority ref/fence tampering through both Prisma and native SQL.
Migration `20260930101900` also advances the generation on reviewed pause,
resume and terminal resurrection transitions. Task-set progress, reminder
firing and todo completion retain their original generation; reopening them
requires a new generation. DeepCRM excludes only its ten reviewed health,
timestamp, counts and guide paths. Its complete identity, authority and every
unrecognized metadata field remain configuration. Ticket `executor_id`
remains a configuration field until a separately reviewed, fenced machine
placement transition proves the original source and candidate capability.
Policy bindings have disjoint branches: team actors require a team policy;
organization access bindings require the exact organization policy and a
closed role or UOA subject. Fixed policy operations validate that subject's
live organization authority, and serving content queries cannot read it.
Migration `20260930102000` adds immutable source-authority snapshots to
`WorkflowRun` and `ExecutionEnvironmentInstance`. The same private mandatory
snapshot predicate checks their original source at creation; changing either
captured reference or fence through Prisma/native writes fails. Unproven
snapshots fail closed. The dispatch continuation uses these child snapshots,
and cannot adopt a mutable installation's latest grant. The separate push
send key now includes the exact team, and actual same-key A/B insert/retry
tests pass independently.
Migration `20260930102100` derives all eight child snapshots in a database
BEFORE INSERT trigger, so native writes, nested Prisma creates and regular
delegates use the same original authority. It calls the fixed no-argument
capture operation in the pinned transaction, rejects a supplied mismatch and
requires the private snapshot predicate. API migrations `20500`/`20600` supply
that predicate, its narrow ACL and idempotent original capture. The actual
restricted source suite proves non-null workflow/environment snapshots with
the same grant and fence and rejects substituted or unproven values. Fixture
sessions carry explicit local immutable authority bindings; no serving
fallback invents one. Absent helpers or missing bindings refuse the insert.
Migrations `20260930102200` through `20260930102500` add conjunctive
parent checks and reverse validation to the existing exhaustive reference
checks. The generated ownership/FK/reference catalogue remains the authority:
all 296 model predicates and the 197 reviewed parent families are present.
The finer parent equations supplement the original 730+9 FK, 636 scalar and
50 typed union dispositions; JSON/provenance completion remains tracked below.
There are 255 explicit field-path equalities across 95 structural families,
four cycle checks and seven fixed purpose joins. Every field/edge path is
checked against the current schema. No query infers ownership from names,
UUID-looking content or a first available parent. Reusable agents may execute
inside another project of their own real team; their execution project is not
incorrectly forced to equal the agent's home project.

Deferred validators read the final current row, so multiple edits inside one
short callback transaction can reach a consistent final state. Deleted rows
are absent from the final checks. Stable primary keys and owning tuples cannot
be changed. The 122 reverse target graphs recheck final active dependents on
parent edits and deletes, including undeclared scalar/array targets. Native
scoped CASCADE removes proven active descendants; original existence keys
still prevent deleting sealed legacy descendants. A before-statement exact
team advisory lock orders structural inserts, edits and deletes before row
locks. Concurrent parent/child writers cannot both commit inconsistent
metadata, while content bodies and external IO do not acquire a long request
transaction. Tests run both parent-first and child-first interleavings.

The immutable `23` migration contained a token replacement defect in the
reverse functions. `24` replaces all 122 function bodies with token-bound
substitution while retaining their exact contracts; earlier applied migration
bytes are preserved. `25` block-qualifies the private PL/pgSQL metadata variable,
so a child column named `anchor` cannot shadow it. Every one of its 1,602 generated reverse lookup branches
executes against actual PostgreSQL. This compilation coverage uses a bounded
privileged fixture and returns no content; separate restricted-role tests prove
the intended positive and negative behavior. Valid board/type moves, root
conversations, target deletion after dependent removal, private descriptor
parents, explicit shared-channel task-set bindings and sole-human app-agent DM
caches are exercised. Cache reads recheck the private DM audience; adding a
second human hides the cached suggestions immediately without blocking normal
membership changes. Callback writes and raw native writes face the same checks.

`security.queue_payload_target_permitted(uuid,text,jsonb)` is an EXECUTE-only
Boolean for the dispatch NOLOGIN owner. It accepts exactly `call.ring-cancel`
with `{callId,userId}` or `workflow.environment.finish` with `{instanceId}`,
checks the current admitted claim/job/fence, exact immutable payload, owner
pair and actual target metadata, and never returns queue payload or accepts a
caller-selected table/path. Missing, sibling, malformed or extra references
fail. The root dispatch suite owns positive claimed-job routing evidence.

Migration `20260930102600` replaces organization-wide home keys with canonical
real-team keys. Each team has one active channel root. App blueprint instances
use `(organizationId,teamId,systemSlug)`, and private DM homes use
`(organizationId,teamId,dmKey)`. Personal assistants are separately owned by
`(organizationId,teamId,ownerUserId)` and active system assistants require an
explicit owner. Existing assistant surface/delegation invariants remain in
force. `27` narrowly replaces the legacy check that prohibited every system
agent owner: only a strict private personal assistant may combine a system
kind with a human owner. A restrictive agent policy checks the original stable
user principal for private agents and personal assistants on every operation.
A sibling human in the same team cannot read a personal assistant's content,
and a private assistant cannot be promoted to shared visibility. Mechanical
service scopes receive no private-agent content exception; fixed broker
metadata remains limited to its declared target fields. The SQL indexes cover active rows so sealed historical homes retain
their bytes and cannot suppress a newly admitted team home. Prisma exposes the
new complete composite selectors; home provisioning uses exact scoped lookup
and locked create/update, and native conflict targets must include the active
predicate. There is no organization-wide home or synthetic-team fallback.
Actual tests create roots, app homes and personal assistants in both sibling
teams for the same human, and a separate personal assistant for another human
in the same team. Exact-team duplicates fail and sibling IDs remain absent.
The same-team other human cannot read, update or delete the original private
assistant, even with its known ID. The five actual PostgreSQL suites pass
47 checks with zero skips after these migrations.

`28` aligns all nine retired local-membership projection checks with the stable
`User.id` foreign keys already installed by `10`. Canonical Prisma relations
also point to that stable subject, so relation reads cannot revive a local
membership mirror. The original audit manifest retains its historical edge
IDs and explicit `legacy_member_projection` disposition. The corrective
compiler validates each exact previous predicate and replaces only those nine
Boolean validators; live membership continues to come from fresh admission.
There is no content-to-OrganizationMember/TeamMember authority path. The
shared stewardship predicate uses product owner IDs without consulting local
membership liveness; restrictive RLS checks the original admitted user.

The native memory suite proves positive own-team lexical results, persisted
recall IDs, nested pool1 transaction reuse, sibling-team/forged-user denial,
private-channel recipient containment, no pinned transaction during inference,
fresh original-proof admission after expiry, and no persistence after session
revocation during model IO. The test uses the canonical embedding dimension.
Package DB/memory lint and typecheck pass after the approved shared runtime
admission prerequisite `c0dbc90f7`.
Package lint and typecheck pass.

Migrations `29`/`30` close the private scope shapes and all 702 actual public
unique-index dispositions. There are 53 corrected keys, 33 canonical Prisma
selector changes and 712 resulting retained/replacement indexes. Real pinned
Prisma upserts use the existing exact-Team structural lock and preserve
select/omit, nested callbacks, rollback and concurrent updates. Six actual
PostgreSQL suites now pass 54 checks with zero skips; schema validation, DB
lint and typecheck pass. Details and the exact mechanical coverage are in
[private natural keys](private-natural-keys.md).

Migration `31` corrects the source-proven `CloudBrowserConnection.projectId`
disposition. This field is an opaque Browserbase project handle sent to that
provider beside the connection's bound API-key reference; it never points to
Nessie's `Project`. The corrective compiler checks the exact immutable `28`
predicate, removes only that false local reference, and retires its false
reverse Project dependency from `25`. Both earlier migration files remain
unchanged. Real connection ownership, stable subject, and browser session
connection/run/thread/agent references keep all their exact-team checks.
The historical audit manifest retains the original disposition; this correction
and its source anchors in `schema.prisma`, `browserbase-client.ts` and
`session-foundation.ts` are the current implementation contract.

Alert reads no longer consult `OrganizationMember` as identity or membership
authority. Every predicate requires the original branded recipient admission;
an optional fresh `AdmittedAuthControl` must match that admission's complete
principal, subject version, SID/generation and organization/team tuple. Ordinary
source-entitled alerts remain available without a management role. Operational
alerts admit the recipient's fresh owner or admin role equally. An author's
role cannot substitute for another recipient's proof. The API's independently
verified original-recipient relay supplies the production brands; this database
suite uses a trusted fixture verifier to exercise the predicate and actual
revocation, rather than claiming a live UOA provider test.

A new independent disposable database,
`nessie_team_isolation_db_api_0930_68b910d1`, applied every published migration
through `31`, AUTH `210` and dispatch `301`, then installed its own five
restricted logins and signing audience. The eight focused database suites passed
65 checks with zero skips through uncached Turbo at concurrency one. New tests
retain the opaque provider handle and key reference in both sibling teams,
reject every foreign session connection/run/thread/agent through Prisma and
native SQL, and prove independent recipient role parity, absent identity
mirrors, source deletion and session revocation. This is a fresh-install proof;
the separately seeded historical upgrade and encrypted-vault purpose checks
remain part of the required remaining work below.

The remaining foundation work is mandatory: finish the 208 JSON/provenance
dispositions and reserved future-agent allocation contract; fixed-point offline lineage and
quarantine propagation; complete role/receipt
revocation/retry/clone/adversarial tests; real pre-upgrade v1 byte/hash proof in
the separately authorized disposable `_upgrade` database. API control/cap
projections and runtime dispatch/realtime proofs are owned by the dependent
tranches. The full system remains behind the implementation/review/deployment
gate until those requirements are integrated and verified.

### Core34 original MCP audiences

`20260930103400_private_mcp_original_audiences` extends the frozen core32
metadata traversal with intrinsic private catalogue ownership and personal MCP
instance ownership. Every existing typed edge and cycle bound is retained.
The private user-credential override on a shared instance has its own owner
policy. An organisation Owner or Admin cannot read a peer's private catalogue,
personal instance, override, OAuth state, encrypted credential, derived tool
registry entry or integration run by knowing its ID. Lower override principals
still require the existing exact-Team typed Agent/Channel/Project/Team/Org
reference guards; principal and instance placement cannot be changed later.

OAuth ingress accepts only the source static/dynamic schema, including the
mandatory original Team and `{kind,ref,fence,subjectVersion}` authority. It
captures `actorId`, `instanceId`, `originalSessionId`,
`originalScopeGeneration`, `originalSubjectVersion` and the optional actual
`clientSecretRef` into immutable scalar metadata. The actor in JSON is
attribution; it must equal the independently verified original human. Only
that same original live SID/generation can take the one-shot state. The AUTH
callback broker must independently re-admit that recorded original before it
hydrates the payload. A replacement browser for the same person grants nothing.
No metadata owner gets the payload, PKCE verifier, ciphertext, IV or authentication
tag. Legacy active state/credential rows without original capture receive a
quarantine receipt and remain intrinsically unreadable and uncapturable. The
historical CHECKs are `NOT VALID`; future writes enforce all pins. Offline
lineage quarantine and separately seeded historical upgrade are still gates.

An encrypted orphan credential captures its original human at insert and stays
private. Shared publication uses three closed, signed AUTH metadata commands,
which cannot return credential bytes or choose an arbitrary table/audience:

- `publishMcpApiKeySecret({secretRef,instanceId})`: the live shared instance
  already references that exact ref, its catalogue has a source-validated API-key
  configuration and is public/published, and the original human currently has
  Owner/Admin management permission.
- `publishMcpTeamClientSecret({secretRef,clientId})`: the actual active
  `TEAM_CLIENT` registration already references that ref in the same Team and
  has source-captured safe registration metadata.
  This is the app client, never a provider user's OAuth token.
- `publishHubspotSecret({secretRef,connectionId})`: the actual active HubSpot
  Team connection already references that ref, with current Owner/Admin permission.

The dynamic registration producer already removes `client_secret` and
`registration_access_token`; its persisted projection is now closed to
`client_id`, `client_id_issued_at`, `client_secret_expires_at`, `redirect_uris`,
`client_name`, `grant_types`, `response_types`, `token_endpoint_auth_method`
and `scope`. DB ingress validates their types and the actual client ID before
capturing `registrationMetadataSafe`, regardless of the caller's boolean.
Unknown provider fields and credential keys are refused. Historical metadata
without this capture remains unreadable; metadata owners receive only the
captured boolean and never the provider JSON.

Each command independently verifies the original live session and immutable
mint owner. Publication is pinned to that one target and cannot be moved to a
new target. Removing the relation removes peer access; an opaque prefix never
establishes the audience. Browser credentials retain original-person privacy;
dashboard/push audiences need their own source-proved fixed placement before
any shared publication. Callback and shared-placement consumers must use the
same original branded authority; those consumer integrations are separate from
this database milestone.

The Personal Assistant binding uses the existing canonical
`pa:<organization>:<person>` room and `system_channel_type=personal_assistant`,
with exactly one active owner member and `principalUserId` equal to that owner.
Ordinary private agents retain the exact `agent:<organization>:<owner>:<agent>`
room and no system type. Both branches require the original human and real Team.

Fresh owned fixture `nessie_team_isolation_db_api_0930_30be2e01` replayed every
immutable SQL migration in lexical order. The complete DB Turbo isolation suite
passed 89 assertions with zero skips, including all five serving catalogue
checks, raw SQL private negatives, shared-placement positives, safe metadata
ingress, original-state consumption, and the canonical PA binding. Focused
ESLint, DB Turbo typecheck, Prisma generation and immutable compiler rerun
passed. This is a fresh baseline proof, not the separately seeded historical
upgrade or a production deployment claim.

