# Hard isolation between teams in one organisation

Status: on 2026-10-02 the user requested finishing already-running work and
handover in a **draft PR**, with no new test round or workstream. See the
[current handover](handover-2026-10-02.md). The draft is not release-ready;
merge and deployment await an explicit resumption of completion.
Verified checkpoints are pushed; the backend remains unmerged and undeployed. [Astra](reviews/astra-final.md) and
[Kimix](reviews/kimix-final.md) independently approved complete package
`859329d912b04464c078d3386cdd41cbcb5ce922` before implementation. Full cutover
verification remains incomplete. Original audit base revision:
`9f135a22ca13c2735366fbdc92b43af99a4a1703`.

The implementation baseline has been refreshed to main
`6a87572c46534da46e9d2090b8e9dd204679c5bb`. The schema, API and database audit
counts are unchanged. Supplemental native menu/authorization-return and browser
control contracts below cover the intervening application changes.

## Local completion checkpoint — October 2

The backend remains on the pushed integration branch for a draft handover,
with no merge or production deployment. Luna owners are closing their
already-running work and preserving exact local evidence and remaining failures. The approved isolation scope is unchanged; no new audit or Astra
review is part of this completion.

| Check | Verified result and boundary |
| --- | --- |
| Full repository lint in the build closure at `0deed1f49` | All root gates, including translations and immutable migration checks, and 44 Turbo lint tasks pass (38 cached). |
| Full repository typecheck launched at `967e518e4` | Protocol build and Prisma generation, 42 Turbo typecheck tasks (36 cached) and the final CLI prepared typecheck pass. Test-only PA fixture changes were integrated while the closure ran; this is not an exact final-tree proof. |
| Full repository build at `0deed1f49` | Root lint and Prisma generation, all 41 Turbo build tasks (35 cached) and the final CLI prepared build pass. |
| Protected API workflow/realtime/drain/replay cohort at `838f3510c` | 32 of 33 assertions pass without skips. The remaining model-card positive is resolved by the separately rerun cohort below; this original mixed cohort has not been rerun as a whole. Original workflow retry and forged starter/retrier cases pass. |
| Protected model-card cohort at `a6a00a33e` | 22 of 22 pass without skips: owner save, seven refusal cases and the task's normal 14 push-surface cases. The existing committed SQL fixture is validated in UOA mode; all dependency builds precede the run. |
| Knowledge and Memory fixture unit cohorts | 57 and 25 assertions pass respectively, without skips. These controlled transaction/authority seams do not prove native RLS. |
| Protected ownership, cloning and to-do cohort | The completed Windows rerun at `eb28900f7` runs all 49 cases: 31 pass, 18 fail, zero skip. All 11 native CI-fixture and nine Windows ACL tooling assertions pass. Five failed cases came from an unrelated Knowledge-space cleanup; its removal is integrated as `410288db5`. The remaining 13 session-admission failures exposed a bootstrap re-entry capped by its initial 30-second admission. The original-exchange renewal repair and held-bootstrap regression pass strict compilation and lint, but their native rerun and the full ordinary API leg remain pending. |
| Worker original-authority unit cohort at `ba010ee5` | All 191 pass without skips, including corrected workflow-failure, subtask replay, Personal Assistant presence, inference, registry and conversation fixtures. Original guards and refusal assertions remain. This is a controlled transport cohort, not native PostgreSQL proof. The separate document-stream cohort passes six cases after its fake transaction implements the actual callback form; it is not a production writer change. |
| First full protected worker unit run on October 2 | All 1,924 tests run with zero skips: 1,670 pass and 254 fail, after all five serving-login catalogue checks pass on a fresh fixture. This is a failed full-suite checkpoint, not final integration proof. Remaining authority fixtures and six reply-placement cases requiring a real scoped transaction are still being repaired. |
| Durable full protected worker unit run at `342e0169a` | All 1,924 tests run: 1,700 pass, 224 fail, zero skip or cancel. All five serving catalogues validate on the fresh worker fixture. The complete private log and failed-case summary are retained outside the worktree; owned clients and children close. Repairs cover all remaining failures, including genuine transaction and row-backed fixtures. |
| Canonical staged-attachment fixture cohort at `0386c1911` | All 60 pass without skips after the eight-task dependency build, typecheck and lint closures pass. The new refusal cases cover existing page/source ownership and a concurrent binding change. This fake-backed writer cohort is distinct from the pending native smoke. Its cleaned production repair is integrated as `9149dcec1`. |
| Worker original-authority cohort at `e512fc663` | 269 controlled unit assertions pass with zero failures or skips after the 31-task dependency closure. This includes original issuer/membership revocation, wrong-Team/person configured-source refusals, Knowledge composition/history, ticket project writes and subtask replay; the complete 1,924-case worker suite still requires a rerun. |
| Fresh single smoke at `36afed45c` | All five serving catalogues validate at 566 committed migrations. The atomic document migration succeeds; omitting shared-run PA presence attribution removes the earlier cancellation. The run now fails with sanitized P2004 in `runHasSocialReach`, whose legacy organization membership read must use the original live UOA authority. Exit 1; all owned children, clients and pools close. |
| TaskSet native fixture repair | The completed original 16-case native run passes ten and fails six, with zero skips or cancellations. Recovery, concurrency and fencing positives pass; finalization setup, entry expiry, invalid local-attempt references and artifact ownership fail. Fixes retain bounded 64-row setup batches, renew only the same original session per service entry, establish the peer session outside the original callback and use a real local-inference attempt plus its admission transition. The initial file writer binds the staged attachment in its page/version transaction, and TaskSet output records the original human creator separately from its agent author. These fixes are integrated through `ca04754b6` and `079535992`; strict lint and the 31-task worker typecheck pass. The expanded 21-case native registration, including the actual processor and both mailbox delivery/drain cases, still requires its rerun. |
| Other-package full local leg | The official protected leg closed with exit 1 at its process deadline. Its closed Knowledge diagnostic reports 207 cases: 156 pass, 51 fail, zero skip, chiefly forbidden legacy identity/membership setup. Runtime and MCP emitted failed cases but did not finish; their totals are incomplete. The 29/29 successful tasks are only the dependency build closure. The launch revision is `cf0205401` with a pending production patch, so this is not an exact final-tree proof. Original-session spreadsheet fixture repairs are pushed as `8cc7c460d`; their focused strict test compiler and lint pass. Eight more captured Knowledge fixture files are integrated as `784a348b7`; their focused lint and eight-task Knowledge typecheck pass. The last two captured Knowledge files are integrated as `23de8c910`; the later bounded other-package leg completed Knowledge with 154 pass, 53 fail, zero skip out of 207. Its remaining Runtime/MCP children have not reached terminal, so this is a failed package checkpoint with incomplete full-leg totals, not final proof. |
| Original worker transaction cohort | The six original completion and two approval persistence cases remain in the mandatory native task. Fresh UOA-mode proof passes 10/10 including parent cases, with zero skips, after a 31-task worker build. Integrated through `a2ed489f4`; full ordinary worker proof remains pending correct test-profile routing. |
| Protected test-profile repair | Captured local failures used local-identity database mode for genuine UOA fixtures. The runner now provisions independent local/UOA databases and selects each complete fixture by structural test imports before loading the test file; it creates no principal or authority. Files and shared-pair groups run serially. Static routing/boundary tests pass; live profile proof and final full-suite runs remain pending. |
| Additional completed fixture repairs | Push-recipient units pass 50/50 with zero skips after genuine original-claim and independent-recipient fixture repair, integrated as `fc4165bf4`. DeepWater fixtures use one genuine issuer per Node file and scoped native transaction clients; Agent Mail passes 153/153 controlled cases. Native budget, file-transfer, resource-slot and nullable research-run regressions retain their actual product parents and original source; their strict compilation and lint pass, while native execution is pending. MCP's 63 controlled authority/tool cases and six app-store predicates pass; all 11 search compiler cases pass after selected-Team SQL bindings were restored; the captured native service families remain under repair. |
| Runtime Ledger/disclosure fixture units | The captured source-admission repairs are integrated as `296908bc4` and `e3bc51ac9`. Ledger identity runs 16/16, disclosure runs 18/18, with zero failed/skipped cases; each five-task Turbo closure, focused strict test compiler and lint pass. Provider/local-directory SQL responses are controlled; these results do not establish native SQL or provider-account authorization. |
| Queued to-do native fixture run | The 288-case native/controlled run passes 273 and fails 15, zero skip: nine to-do cases refuse a second personal-settings relay, while six budget-alert unit cases also fail. The shared suite issuer/relay and budget fixtures are integrated through `bc774ad16`; the budget controlled cohort passes 8/8 without skips, and the worker build and typecheck each pass 31 tasks. No to-do native positive is claimed from the failed setup; its native rerun is pending. |
| Agent-configuration native fixture | The original ten cases now use the genuine issuer and each original person, with real attachment/page transactions and issuer revocation. The scoped corrections are integrated through `cf0205401`; static compilation, lint and the worker typecheck pass. Native execution remains pending. |

The model grant registry correction registers an already FORCE-RLS-protected
table in the serving Prisma metadata; it does not regenerate immutable SQL.
The smoke execution correction omits a missing storage-ledger Team owner so
the original signed database admission derives it; every explicitly supplied
owner still undergoes normal validation. The fresh single-smoke diagnostic
establishes that the reference category passes and the parent category refuses
with SQLSTATE `23514`. The canonical migration created the page and immutable
version while leaving the staged attachment's page backlink empty, violating
`security.valid_knowledge_page_versions_parents`. The cleaned repair binds the
exact active, unowned attachment to its page in the same scoped transaction,
with every inspected owner predicate repeated in the conditional update. The
database rule remains unchanged; temporary tracing and forced constraint checks
are absent from the integrated source. Its fresh single smoke reaches the separate social-reach failure above; the
multi-instance smoke and complete isolated local test run remain pending. Rendered Team
switching and required release checks must be
green before the single final PR and exact-SHA deployment.

## Preserved earlier full-stack checkpoint

The frontend team-switch/reset change was delivered in
[PR 1051](https://github.com/UnlikeOtherAI/Nessie/pull/1051). The backend isolation
branch has not been merged or deployed. Its existing completed proofs include
the [six original-browser provider assertions](original-browser-teardown.md),
the [53 native/provider results for public connectors](native-public-connectors.md)
and [27 pristine bootstrap assertions on five independent fixtures](api-pristine-build-proof.md).
Provider and signed UOA HTTP responses in those provider proofs are controlled;
they do not establish live external-provider or production behavior.

The complete local API/admin build and typecheck closure passes 75 of 77 tasks;
the admin build and typecheck pass. The full API source check has nine diagnostics in the existing
notification paths: knowledge shares, announcement audience, push attention and
team invitations. Thirty-four dependency tasks pass; that is not a passing API
build. Those recipient writers, their original author/recipient transaction
boundary, the configured-source producers and the legacy deploy reconciler
must be completed before cutover. API, database and worker owners retain their
separate worktrees; integration owns the complete local application run.

The [historical rerun](historical-activation.md) passes six of 13 assertions and
refuses activation with the original `BOARD_ARCHIVED` predicate. Its focused
private-binding test was cancelled at the existing 60-second bound. The final
Voice323 cohort passes 37 of 37 assertions after correcting the original broker's
offsetless UTC expiry serialization. Original issuer, device, SID, generation,
CAS and native clock predicates remain intact. All five closed catalogues pass
and owned children and pools close. The independent message-channel
reference-integrity refusal remains. Its four SQL corrections remain drafts;
fresh committed lexical Voice/device verification still must pass.

The admin is running with hot reload on this worktree's fixed port 5575. Actual
API startup correctly refused the older occupied fixture's unprepared local
installation. The complete application run therefore receives its own fresh,
explicitly configured fixture; another fixture's readiness or session cannot
substitute for its original source.

These are release blockers. Fixes must preserve the reviewed original-source,
private-recipient and archived-content guards, rather than remove functional
coverage or turn refusal into success. The complete local stack, both-Team
UI/API/database flows and required release gates must pass. Remaining source
and migration drafts, failed checks and protected evidence are retained;
worktrees must not be removed while they contain unfinished work. No further
Astra review or unrelated capability is part of this completion.

## Required outcome

Selecting a team selects exactly one product data boundary. Two teams in the
same UOA organisation must have independent projects, rooms, conversations,
agents, knowledge, files, memory, boards, runs, approvals, integrations, secrets,
computers, notifications, search and local browser state. An organisation role
or membership in both teams does not merge their data. A person changes team
through the existing verified team switch before accessing the other team's
content. Public means public within the selected team.

UOA remains the authority for identity, organisation/team membership, roles,
branding and other organisation policies it owns. Its organisation-level access
and policy may govern both teams; this is not permission to aggregate their
product content. There is no additional team picker, isolation dashboard,
duplicate identity store or new alternate navigation framework.

The existing project/channel/private-conversation restrictions still apply
inside the team. Team isolation is an additional necessary boundary, not a
replacement for channel participation, disclosure basis or resource grants.

## Confirmed causes and coverage

- `docs/standards/team-model.md` currently permits organisation-wide public
  project reads and organisation-admin management of sibling teams. The new
  requirement supersedes those rules and Rule zero's ambient-context advice for
  the **team** data boundary. An explicit project filter remains optional inside
  the selected team.
- `api/src/services/team-target.ts:createTeamEnvironment` creates the legacy
  anchor Project before its Team and leaves canonical `Project.teamId` unset.
- `packages/team-admin/src/resource-authority.ts` and project/channel readers
  admit organisation roles without first requiring the exact owning team.
- Personal Assistant and global-agent homes are keyed by organisation and user;
  system teams and the shared channel root belong to the whole organisation.
- Disclosure, knowledge/search, communications, accounts and notifications
  union reach across a person's teams. Shared caches are not the primary cause.
- The database has 295 Prisma models, no RLS policies, and one unrestricted
  Prisma pool shared by API and embedded worker. Queue/realtime use native pg
  connections as well. Production's Postgres bootstrap user also serves as the
  API/worker database user and can bypass RLS.
- A read-only observation of production with FullSend selected showed both
  FullSend and UnlikeOtherAI projects and shared agent conversations. No
  production data or session was modified for this observation.

The companion [API audit](api-audit.md), [database audit](database-audit.md) and
[flow audit](flows-audit.md) supply the exact inventories and evidence. The
database inventory must account for every current Prisma table, native-SQL
table, view and partition, rather than protecting a handful of examples.

The [transaction and audit contracts](transaction-and-audit-contracts.md) freeze
the database transaction proof protocol, replay protection and historical
audit-chain transition. They supersede the initial less specific descriptions
below. The [relationship contract](relation-integrity.md) and its
[machine-readable manifest](relation-integrity-manifest.json) freeze all 295
models, 730 Prisma and nine SQL-only foreign keys, 636 indirect references,
50 discriminated unions and 208 JSON/derived fields. The source-only validator
checks exact set closure and source anchors; it is not runtime or RLS evidence.
The [runtime and event contracts](runtime-and-event-contracts.md) fix the
claim/admission/hydration order, reference-only NOTIFY transport, transient
retention, scoped replay and external capability delivery.
The [control-plane contracts](control-plane-contracts.md) freeze every exceptional
role, table kind, field projection, admission receipt, callback and maintenance
operation. Their named procedures are target implementation contracts rather
than claims that the current unrestricted implementation already enforces them.

Freeze the inventory's mixed/non-content exceptions as follows. Unlisted fields
and operations remain team content or denied; no class permits a generic
unscoped delegate/include/raw-query surface.

| Exception | Allowed inherited/control projection |
|---|---|
| Identity and real-team directory | Stable subject/session/external-org/external-team references, verified live UOA labels/branding/roles and selectable team metadata. Token refresh/revocation and one-use switch intents stay issuer/subject restricted. No project, room, history or activity nested in the directory. |
| Organisation access/policy | Typed capability restrictions, automatic-membership relay rule/receipt IDs and status, organisation budget caps and explicit access settings. No free-text team prompts, source data, team grant details, usage ledger, spend history or activity. Per-team restrictions remain exact-team. |
| Inference control plane | Approved provider/model identifiers, capability/availability limits, numeric routing/cost policy and redacted health. An org-funded credential is used only by a bounded broker for an admitted team; no credential/config/history row is returned to a member. Team-authored profiles/revisions/prompts remain team data. |
| Public descriptors/platform | Immutable code/registry-seeded builtin tool/product/model descriptors, public platform news/images and principal-only public-news read receipts. Team-authored/private catalogue entries, tool grants, instances, credentials and custom descriptions remain team data. |
| Operational brokers | Rate-limit/bootstrap/push/provider signing material, execution capacity, registry sync and prune counters are specific server operations with typed results. No general member enumeration, stored payload dump or arbitrary privileged SQL. Email suppression checks return only the allow/refuse decision for an admitted send. |
| Opaque/pre-auth state | Exact subject/nonce/purpose/expiry-bound token/state operations. After binding to a product source, retain the exact owning team. Queue, OAuth secret/state, webhook, pairing and push claim capability never authorises an org-wide content query. |

`PolicyRule`/`PolicyBinding`, `Budget`, `ScopedSetting`, inference tables,
catalogue/registry/health, mail domain and OAuth client rows need the explicit
immutable kind or coherent split named by the database audit. Broad `scope=org`,
`systemManaged`, `visibility=public`, creator ownership or NULL-team values are
not substitutes for the allowlist. Broker tests must prove secret/content fields
are absent even when a malformed row carries them.

## 1. One admitted team data scope

Introduce the shared, immutable `TeamDataScope` contract in the existing
database/runtime ownership layer: local organisation ID, real owning team ID,
principal ID/type and the verified authority needed to admit that exact team.
The external UOA org/team tuple must match the local bindings exactly.

Admission verifies the session, revocation, exact selected team's binding and
fresh UOA authorisation. UOA-bound requests may not use stored `TeamMember`,
`OrganizationMember` or profile mirrors as their membership authority. The
no-IdP install continues to use its explicit local membership rules. Missing,
inactive, mismatched or unverified team scope fails closed. An org admin who
may enter several teams still operates on one selected team at a time.

Root each Fastify request in AsyncLocalStorage before authentication. Set its
scope once after successful admission, including voice and paired-agent
credentials on their opted-in routes. Do not use a process-global current team
or `enterWith` across unrelated requests. A nested operation cannot replace the
admitted team; a validated team-switch operation completes in the narrow auth
control plane and produces a new session for the next request.

All shared resource predicates accept the scope or operate with the scoped
database facade. Require the exact team **before** applying public visibility,
creator ownership, role checks, disclosure grants or explicit filters. Caller
supplied team/project/resource IDs do not override the admitted scope. Preserve
existing indistinguishable 404 refusals for inaccessible resource IDs.

## 2. Canonical ownership and legacy data

Complete the model's ownership inversion. A real Team has its organisation
binding; every live Project belongs to exactly one real Team. Channels, agents
and their system homes use that team. The owning team is not a second hierarchy
or a copy of UOA's labels. UOA organisation/team labels come from UOA's API and
a bounded non-authoritative cache.

Add `Team.organizationId`, move every reader/writer to canonical
`Project.teamId`, then drop the inverted `Team.projectId` in an explicitly
registered deploy-incompatible contract migration. If the legacy linkage and
canonical linkage disagree, the row and dependent lineage are quarantined;
neither linkage wins by precedence.

Every content row has an enforceable organisation/team pair. Reuse the existing
canonical `teamId` where present; add it to content descendants lacking it.
Materialise the same pair on events, queues, files, secret material and other
indirect descendants so RLS predicates do not recursively traverse hundreds of
tables. Enforce every content-to-content relationship with composite keys or
explicit integrity triggers, including polymorphic references and native-SQL
writes. A valid own-team row cannot point to a sibling team's parent, source,
attachment, agent, connector or secret. Team ownership is immutable through
ordinary application updates.

Backfill only from existing exact bindings and single, consistent parent
lineage. Run the existing team-shape inspector and an exhaustive ownership
report first. Multiple candidate owners, orphaned roots, mixed-parent lineage
and organisation-only historical content are not assigned by name, oldest row,
creation timestamp, current session or the author's current memberships.
The offline migration may use a legacy inverse anchor as structural proof only
when exactly one non-system real Team claims that Project, its organisation and
external binding are independently verified, and every canonical and dependent
source proof agrees. A missing canonical link caused by the provisioning bug is
not itself ambiguity. Conflicting or multiply claimed links quarantine; no
serving reader keeps the inverse link as a compatibility fallback.

Preserve unresolved legacy bytes/rows in an explicitly recorded quarantine.
They have no admitted team and no content policy makes them readable. New rows
must have an owner; an ordinary request cannot create or unquarantine an
ownerless row. An operator may later record an exact assignment through an
audited migration utility with a preview, parent consistency checks and atomic
write. Never copy historical content into both teams, silently choose the first
team, drop history or expose a compatibility org-wide fallback. Backfill reports
contain row IDs and structural reasons, not message text, secrets or profiles.

Replace the organisation channel-root/system-team exception with a per-real-team
root. Code-owned system-agent blueprints are reusable; their persisted instance,
private home, history, memory and user overlay are per team. Keys include
organisation, real team, user and blueprint where relevant. Do not keep
synthetic Teams as a parallel org structure. Proven legacy content is re-homed
once; ambiguous legacy shared homes are quarantined.

## 3. PostgreSQL RLS and credential separation

Use `ENABLE ROW LEVEL SECURITY` **and** `FORCE ROW LEVEL SECURITY` on every
team-content table. Both `USING` and `WITH CHECK` require an exact verified
organisation/team pair. No scope, invalid/expired scope, a different team or
quarantined ownership yields no rows and denies writes. There is no
organisation-admin content bypass, default organisation-wide policy, optional
production enforcement flag or application-settable `system`/`bypass` setting.

Bare arbitrary GUC strings do not prove authorisation. Carry a short-lived
signed scope assertion into each transaction; PostgreSQL verifies its signature,
expiry, purpose and exact pair before trusting it. Use the installed pgcrypto
extension. Keep the verifier key in an owner-only schema/table; a minimal
`SECURITY DEFINER` verifier has a fixed search path, revoked PUBLIC privileges,
strict bounded parsing and no arbitrary SQL/content access. The runtime login
cannot read/change keys, mint assertions in SQL, change policies, assume an
owner role, create functions or use TRUNCATE. The server signs only scopes that
its admission path has already verified. Arbitrary SQL cannot switch teams by
editing `set_config`; an expired assertion is not rescued by stale membership.
Key installation/rotation uses the separate deploy/migrator path and never logs
the value. Audience/version/key ID are explicit to permit overlap during key
rotation; no unverified legacy token format is accepted.

Each assertion also binds the PostgreSQL database/audience, backend PID and full
transaction ID obtained after BEGIN on the pinned connection. The verifier
compares PostgreSQL's own values; another GUC cannot supply them. A captured A
assertion is invalid in a later B transaction even on the same pooled backend.
Sign a fresh assertion for every transaction/retry, never extend stale
admission, and enforce session/capability revocation and fenced job claims as
specified in the transaction contract.

Verify expiry at statement time and compute the authenticated pair once per
statement, rather than recalculating an HMAC for every returned row. Bound token
length/shape and use an explicit signing purpose distinct from access JWTs.
Scope natural uniqueness and idempotency keys by real team; normalise constraint
errors so RLS-bypassing FK/unique checks cannot confirm a sibling resource.

Separate schema/migration ownership, scoped content runtime, narrow auth/policy
control plane, and queue/sweep discovery privileges. All serving content roles
are non-superuser, `NOBYPASSRLS` and non-owners. Their credentials are distinct
from the bootstrap database credential and never retain migration credentials
in API/worker containers. Control-plane roles have table/function-specific
grants and cannot read content. Queue claims and sweeps enumerate only the
opaque job/record ID, exact org/team and scheduling/lease facts needed to enter
a team-scoped operation. No user-facing handler accepts a broker identity.

At startup verify role attributes, ownership, grants, RLS/forced-RLS/policy
coverage, verifier readiness and schema version. Refuse to serve if configured
with a privileged content login or incomplete protection. Tests must use the
real restricted role; a superuser-only pass is not RLS evidence.

PostgreSQL documents the owner/superuser bypass and that referential-integrity
checks bypass RLS, which is why roles and relationship constraints are separate
requirements: [row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)
and [transaction-local settings](https://www.postgresql.org/docs/17/sql-set.html).

## 4. Prisma and native pg execution

Do not hold a transaction around an HTTP request, SSE connection, model call,
browser session or whole worker run. AsyncLocalStorage carries authority; each
database operation opens a short transaction, sets transaction-local verified
scope, performs the operation on **that transaction's client** and commits or
rolls back. Pool reuse cannot retain a previous caller's scope.

Own the Prisma facade at `@nessie/db`, where the shared singleton is currently
constructed. Ordinary delegates, relations, aggregates, counts and raw SQL all
pass through it. Existing callback transactions set scope once and expose the
pinned client. Same-scope nested work has an explicit supported contract;
changing scope inside a transaction is refused. Dispatch directly on the pinned
transaction delegate, not on a query-extension callback whose query could
execute on the original pool.

The lock resolves Prisma 6.19.3. Avoid depending on undocumented PrismaPromise
batch internals: convert the nine production array transactions to callback
transactions, preserving their atomicity, result shape and non-isolation options.
Authenticated content uses READ COMMITTED so revocation/fence checks observe
changes before the next statement; explicitly migrate the existing repeatable-
read executor transaction. Verify
lazy-query construction, rollback, nested transactions, concurrent requests,
raw queries and pool-size-one reuse against that locked version. No proxy or
type cast can be accepted without executable tests of the actual Prisma path.

Native pg pools follow the same BEGIN → transaction-local scope → statements →
COMMIT/ROLLBACK contract on one checked-out connection. Queue claim and LISTEN
transport use their narrow brokers. Content/event persistence and replay use
the exact team scope. Existing raw search and maintenance queries receive the
same enforcement; do not assume Prisma alone covers them.

LISTEN/NOTIFY is not protected by table RLS. The shared notification bus carries
only opaque event/record IDs and structural org/team routing facts. Persist
content-bearing transient events (thinking, document/spreadsheet edits and
presence included) behind the same scoped read, or use an authenticated isolated
transport with equivalent guarantees; never send plaintext content on a shared
Postgres channel that any listener can subscribe to. This preserves live-only
delivery semantics without making the notification bus a content side door.

## 5. API, workers, agent tools and external surfaces

### Provisioning and first-entry seeding

Choose the directory-first protocol. Under fresh exact UOA authority and a
one-use switch/first-entry intent, the narrow auth broker creates only the real
Team directory binding, with its direct organisation binding. It returns a
session for that verified team. It never reads/writes Project, Channel, board,
knowledge or agent content. The new session's first ordinary scoped request
seeds its Project/channel root, initial board, per-team system-agent homes and
My Docs under normal signed team scope and a per-team advisory lock. The seed
is idempotent and atomic within that team's content transaction. If directory
creation succeeds but seeding is interrupted, retrying admission completes only
that team's missing roots; no org-wide content lane or bypass is introduced.
Concurrent first-entry requests must produce one set of roots. Team creation
and switching use the same protocol and existing entry surfaces.

### Content authority and asynchronous work

Update shared authority/viewer types before route-by-route propagation, using
the API inventory to prove every family is covered. Enforce team ownership on
collections, counts, detail reads, writes, bulk operations, joins, downloads,
share links and user-visible errors. Organisation-only resource IDs are not
content authority. Organisation configuration responses allow only intended
policy/identity fields; no sibling-team content is nested in those responses.

Provider connection identity/dedup keys and OAuth state include the immutable
owning team, not only org/user/provider/external account. The real-team UOA
directory/roster returns selectable identity metadata without sibling channel
IDs, project IDs, authored status/presence or call-provider configuration.
Presence, product status schedules/rules and favourites are team owned.
Attachment publication separates verified UOA/profile/org-brand identity assets
from team-authored agent/project/feedback assets; an avatar/publication arm must
not make arbitrary team files readable from another team.

Dispatch each job under its persisted owning team, derived from a validated
producer/resource and preserved over retries, resume, sub-agents, checkpoints,
mailbox delivery, workflows and outbox receipts. A broker enumerates work but
does not run arbitrary content handlers unrestricted. A queue payload cannot
change the team of its source run/thread/agent. Sweeps enumerate scope/IDs then
process each item under that exact scope. Detached work must not inherit an
unrelated request's ALS context.

Personal Assistant tools, ordinary agents, paired agents, voice, external
harnesses and integrations use the same team boundary as a person's route.
Disclosure basis and source/destination checks never treat all of a person's
teams as implied by one DM. Cross-team delegation, sharing and memory reuse are
refused even if the requester belongs to both. Organisation identity/policy
reads are explicit, narrow capabilities, never a content fallback.

In particular, remove the sole-reader union/subtraction in
`disclosure-viewer.ts` and `disclosure-reply-basis.ts` that currently declassifies
all of a human's teams in a private home. Rewrite the accepted old tradeoff in
`docs/standards/disclosure-boundaries.md` alongside the implementation.

Search, embeddings/retrieval, knowledge export, attachment/thumbnail/archive
reads, connected-account caches, CRM/mail, MCP vaults, browser recordings,
executor sessions and integrated-product handoffs are team scoped at both
source and sink. Protected downloads/previews/range reads go through the
authenticated team-scoped API gateway; a client does not receive an external
storage bearer URL that survives an account/team switch without rechecking
authority. Reuse the file service's streaming path and existing blob cache.
Inventory and drain/expire old issued storage capabilities during rollout
before claiming enforcement. New team data cannot reuse a sibling installation's
grant/secret by reference.
Realtime membership, fanout, durable replay and push recipient resolution carry
the same team pair; reconnect/Last-Event-ID cannot replay a sibling event.

## 6. Browser/native transitions and reachable behaviour

The existing team switch is the doorway. Its selected team applies to the
sidebar, Projects, Channels, Knowledge, Clients, Admin content, agent homes and
search. Reuse the existing surfaces and shared native/web navigation contracts.
No new isolation UI or redundant team selector is needed.

Use one identity/context key containing API origin, human, organisation and real
team for content-bearing caches, read caches, blobs, recents, drafts, editor
sessions and optimistic writes. Re-scope queries and streams. Stop the previous
team's streams, cancel pending reads/writes where safe, and retire old mounted
overlays/editors when the boundary changes. An old response must not repaint
the new team's screen. Preserve a draft in its original team's namespace.
Unscoped persisted recents/drafts are never displayed under the new key. Native
push/deep links first verify/switch the destination team; a deep link cannot
paint content from another team while the selected team remains unchanged.

Voice transcript outboxes, OAuth continuation markers and diagnostic storage
exports use this same key. A retry drains only its original admitted scope;
discarding a failed transcript does not silently move it into the new team.
Unscoped legacy outboxes are held separately until their ownership is proven.
The newer `useAuthorizeCommsConnection` native foreground callback also captures
the originating context generation; a late provider return cannot refresh or
complete another team's connection flow. Native screen-bar/menu requests carry
the context generation as well as live layer/owner IDs, and a team change
retires the previous menu/Back/overlay state through the existing framework.
The new `test:e2e:team-destinations` fixture is useful for placement controls but
its intercepted mutations are not server/RLS proof; the isolation evaluation
still uses the real API and restricted PostgreSQL paths.

An installation's verified selected org/team and selection generation determine
its push/badge scope. Badges count only that selected team's unread items. Push
claims carry the destination org/team/generation and stale deliveries are
discarded. OS-visible payloads use a generic activity label without team content
or resource names; hydrate details only after the device confirms the matching
verified scope. A notification/deep link carries an opaque destination reference
and may open content only after the existing authorized team switch. Neither an
org-public mention nor membership in both teams expands recipients, unread
counts or memory retrieval. PA/native memory remains exact-team even in a
private home.

## 7. Durable negative verification

Seed one organisation with teams A and B and another organisation C. Use
uniquely identifiable sentinel content for every protected ownership root.
Include a person only in A, a person only in B, the same person in both, an
organisation owner/admin, a team role, private-channel outsiders and service
principals. Run in local no-IdP and live-authorisation-stubbed UOA modes with
real application and PostgreSQL paths; stubs model UOA decisions, not database
isolation.

Required database cases:

- Role/grant/policy coverage equals the complete classified schema, including
  new tables and SQL-only relations; unclassified content fails the coverage
  gate. Runtime cannot own tables, disable RLS or assume a privileged role.
- No scope, forged/expired/wrong-purpose assertion, malformed IDs, wrong org,
  wrong team and bare/set-to-another-team GUCs all fail closed.
- Unfiltered SELECT/count/aggregate/join, relation loads and raw SQL cannot see
  B in A. INSERT/UPDATE/upsert/delete/bulk operations cannot change B or create
  mixed-parent rows. Existing unique/FK errors do not become an existence oracle.
- Real Prisma callback transactions/rollback/nesting and native pg pool reuse
  pass; concurrent A/B work and exceptions cannot contaminate the next borrower.
- Ownership migration/upgrade preserves counts/bytes, records ambiguity and
  leaves quarantined rows unreadable; mixed lineage is refused, not guessed.
- Jobs, retry/resume, sweeps and realtime preserve scope without an unrestricted
  content runtime connection.

Required API cases cover every inventory family, not just sidebar endpoints:
enumeration, search, pagination/cursors, details, write attempts, guessed IDs,
download/share URLs, system-agent history, connectors/vaults, async runs,
notifications and replay. The same human/admin active in A gets no B content,
then obtains only B after a verified switch. UOA revocation fails the next
request/work admission without reverting to local memberships.

Headless Playwright drives the real locally served admin/API on fixed worktree
ports and a dedicated database. Capture screenshots of the affected sidebar,
projects/channels, knowledge/search, Clients and agent histories. Test a switch
with an open editor, slow response, pending event, recent channel and draft;
assert both DOM and network payloads contain no other-team sentinel. Return to
the original team and verify its own draft/history. Test mobile-sized rendering
and native bridge contracts where altered. Keep these as durable evaluations,
not a one-off screenshot or response fixture that pretends to be PostgreSQL.

Include voice outbox retry, OAuth completion after switch, diagnostic export,
push queued before switch, stale installation generation, badge totals and
public mentions. Use the dual-member and org-admin fixtures for PA/native memory
retrieval, not only the member who lacks access to B.

Run tests through Turbo with DATABASE_URL and the required fixture encryption
ring. Use dedicated disposable migrated databases, reuse the shared Postgres
container, never migrate/reset the shared development DB. Announce heavy work
on Resources — Minis; bound concurrency and use Minis for expensive builds if
Mac memory is pressured. Required GitHub checks and relevant browser flows must
pass before the single final PR can merge.

## 8. Deployment, rollback and delivery

The ownership/RLS transition is deploy incompatible. Register its migration(s)
in `api/prisma/deploy-incompatible-migrations.json` so the existing deployment
drains every old API/worker replica before migration and role changes. Old
unscoped replicas must not serve concurrently with the protected generation.
Prepare backups and structural/quarantine reports before enforcement. Use only
immutable new migrations; no edits to historical migrations or shared state.

Extend existing deploy/local/test provisioning to install distinct runtime and
control credentials plus verifier keys outside the checkout. The migrator
applies schema and grants, validates protection, then the protected API/worker
start and pass health and exact-role probes. No automatic rollback may restore
an unrestricted old binary over protected data. A failed rollout stays closed
and reports the failing validation; do not disable RLS to make health green.

Update `brief.md`, team-model, disclosure, global-agents, knowledge/search,
notifications, account/resource and deployment/testing standards as their
contracts change. Retire the superseded cross-organisation-sharing overview,
architecture and delivery specs under `docs/plans/2026-09-19-cross-organisation-sharing/`
to `docs/done/` with the isolation contract and cutover consequence recorded:
existing cross-team/cross-org shares stop resolving. The structural quarantine
report enumerates drained `ResourceShare` grants by ID, without their content.
AGENTS.md/CLAUDE.md get one concise isolation signpost, not
another inline subsystem manual. UOA duplicate-profile/membership projections
identified by the audit are an existing authority violation: stop using them as
bound-deployment authorisation or copying labels into the new ownership model;
record the API-backed removal/migration plan and keep authoritative access live.

Integrate all agent branches in this integration worktree, audit the complete
brief/manifest, open one final PR, attach it to this task and merge only after
required green checks and rendered-flow checks. Verify deployment at the exact
promoted revision and revisit the authenticated production team surfaces without
altering other tasks' sessions. Report implementation, CI, deployment and live
proof distinctly. Remove completed task worktrees/branches only after their
changes and durable review/verification records are safely delivered.

## Implementation tranches after both reviews

1. Database owner: first freeze the per-table M/Q/X kind/split, owning
   role/broker and projection manifest, plus every declared/opaque relationship
   disposition, as reviewed planning artifacts. Wire these into the coverage
   gate so an unfrozen/unknown table or reference fails. Then implement canonical
   ownership schema, exhaustive table manifest,
   immutable ownership/quarantine migrations, signed RLS, role/grant integrity,
   scoped Prisma/native-pg facade and focused actual-Postgres tests. Update
   affected Prisma fakes to match new ownership and lookup contracts; they do
   not replace the real restricted-Postgres evidence.
2. API/domain owner: verified admission, real-team system homes, shared resource
   authority and all API/agent-tool source/sink propagation, with negative route
   tests and scoped provisioning.
3. Flow owner: UI/native context transitions, cache/recents/drafts/streams,
   team-bound surface reads and durable dual-team headless browser evaluation.
4. Integration owner: worker job/sweep/realtime scope propagation, deploy and
   credential provisioning, standards, cross-tranche integration, adversarial
   verification, CI/PR/deploy and final live evidence.

Dependent tranches start from the updated integration branch after the schema
and scope contract lands. Every writing agent uses only its assigned worktree;
reviewers use separate read-only worktrees. Sub-agent commits are pushed
immediately and integrated explicitly. No implementation begins while a review
blocker remains unresolved.

Each implementation tranche produces a scoped branch and self-review record
before integration; the final PR cites those reviewable commits and the durable
verification evidence. No branch is accepted only because its summary says it
is finished.
