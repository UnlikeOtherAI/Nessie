# Remember learning: team-isolation integration gate

Status: integration blocked; PR 1052 remains draft. This is a review of branch
code, not a claim about production data access. The parallel **Nessie: Team
isolation** work owns the admission, database and migration foundations. Its
contracts were reviewed at `cc77447b6`; the reviewed DB39/API317 prerequisites
through `ee4d69f46` are integrated on 30 September 2026. The memory task owns the
eight-table schema, owner derivation, composite integrity, immutable correction
migration and restricted-role tests. The isolation owner and database specialist
approved the ownership ledger and AUTH220 boundary before SQL was edited;
migration order is coordinated before publication.

Release preparation merged Remember.ninja #19 (exact Team contracts and complete
response guard), deep.agent #8 (canonical consumer), and Remember.ninja #20
(browser-safe contracts). The admin production bundle and source lint pass.
The latest integrated isolation foundation is pushed checkpoint `a46349aa3`;
its pending API/compiler and notification source boundaries still block release.
The fixed expiry draft is documented separately; remote SQL authority remains
an independent unimplemented activation gate, and remote learning stays disabled.
Do not copy uncommitted work or introduce a competing admission mechanism.

## Required boundary

The selected real UOA team is a content boundary inside its organisation.
Personal means one person **inside that team**; shared means that team. Being
an organisation administrator, owning an agent, or belonging to both A and B
does not unite their content. A real team switch is required to access B.

Canonical Remember cohorts must therefore require external `organizationId`,
`teamId` and `agentId` in both branches, plus `subject` for personal scope.
All private natural keys lead with organisation and team. Local owner columns
use the exact local team bound to that external UOA tuple. UOA remains the sole
identity and membership authority; these are references, never profile copies.

Evidence, descriptors, cursors, receipts, dependencies, verification, ranking,
suppression, context pins and processor consent obey the same boundary. A
personal destination does not permit sources from a sibling team. `public`
means public within the admitted team. Removing a name from private-derived
guidance does not change its audience.

Team containment and private audience are independent checks. A personal
provider conversation or credential-derived source keeps its original subject
and source restriction, even within the same team. Streams, events, reviews,
grants, run pins and callback delivery must preserve that restriction; a
de-identified summary or shared agent does not authorize a shared cohort.
The learning classifier selects a proposed kind, never disclosure authority.

## Reviewed gaps

| Area | Current memory branch | Required integration |
| --- | --- | --- |
| Personal canonical cohort | The pinned canonical contract requires exact team in both scopes; legacy remote personal RLS still checks organisation and subject only. | Fence record/review ownership and all derived natural keys by team; seal unproven historical owners. |
| Personal source/destination | Source, destination, cohort and processor checks require the exact team in both scopes; inherited private authors and basis restrictions remain independent. | Preserve these rules in the pending database and callback continuation. |
| Remote SQL authority | Remember `learningTransaction` accepts plain identifiers and mutable `app.learning_*` settings; `maintenance=true` bypasses audience policies. | Verified original admission, transaction-bound signed proof, restricted serving credentials and fixed maintenance capabilities. Mutable scope settings cannot confer authority. |
| Nessie persistence | The eight-table correction now enforces exact Team ownership, private source lineage and closed-catalog classification under restricted PostgreSQL. | Preserve the immutable correction and finish original-source callback admission before release. |
| Original request/job | The outbound broker compares attribution to the original branded `TeamAdmission`; the fixed callback restores that same SID or original configured source/claim across replicas. Local actual-source proofs pass; final integration remains gated. | Preserve immutable source binding and preserve the reviewed callback checkpoint; stored actor JSON cannot confer authority. |
| Directory lookup | The bridge no longer reads `Team` or reconstructs identity from a directory. | Retain the original-admission contract; the model removes the inverse relation and forbids serving `SELECT Team`. |
| Callback and maintenance | The callback uses a fixed admitted database purpose and original-source replay fence. Remote maintenance and callback expiry pruning remain unimplemented gates. | Complete fixed remote maintenance and original-sweep expiry pruning; no organisation-wide content bypass. |
| Transaction duration | Remember authorizes sources and can rank through network calls inside a content transaction. | Bound short transactions; perform remote authority/model work outside them and revalidate exact evidence/authority before commit or delivery. |

## New Nessie storage inventory

The isolation owner must classify these exact models and SQL tables, including
their indexes and references. A general organisation policy is insufficient.

| Model / table | Ownership and integrity contract |
| --- | --- |
| `LearningCohort` / `learning_cohorts` | Exact organisation/team/agent; private subject or shared kind; immutable owner; per-team configuration and processor consent. |
| `LearningEvidenceStream` / `learning_evidence_streams` | Same team as cohort, agent and originating thread; original private subject/source audience retained; scoped sequence/cursor natural key. |
| `LearningEvidenceEvent` / `learning_evidence_events` | Same team as stream and source/run/task; original private source audience retained; source references resolve only through original admission; scoped event deduplication. |
| `LearningSourceGrant` / `learning_source_grants` | Exact original admitted team, principal, private source/destination audience and authority/fence; binding and request are content; no generic JSON actor reconstruction. |
| `LearningReview` / `learning_reviews` | Same team and private source audience as stream; immutable evidence window and original background admission; scoped idempotency and worker fence. |
| `LearningRunMemory` / `learning_run_memories` | Same team and private audience as run/revision owner; pins cannot survive withdrawal, team changes or revoked original admission. |
| `LearningAuthorityRequest` / `learning_authority_requests` | Explicit fixed callback replay-control classification; opaque replay ID and lifetime confer no content authority. No generic serving CRUD. |
| `LearningEvaluationProof` / `learning_evaluation_proofs` | Exact team/agent/cohort and immutable verification lineage. Explicit fixture IDs are not native Nessie run/thread/browser foreign keys. Native outcome proofs need separately typed same-team structural references; a synthetic fixture cannot certify an arbitrary production procedure. Scoped anti-alias keys apply to both branches. |

Match the isolation foundation's sealed historical convention. Physically
nullable ownership is allowed only for sealed rows whose original exact team
cannot be proven; every active row requires verified organisation/team and
same-team parent lineage. Do not backfill an ambiguous row from the current
session, a label or an unverified JSON field. Sealed rows cannot collide with
active private natural keys or become runtime evidence.

Remote Remember ownership must likewise cover records, revisions, sources,
dependencies, reviews, receipts, intervals, cursors, epochs, suppression, use,
verification, trial plans, outbox, maintenance events and observations. Cross-team
dependencies, source erasure and suppression may not mutate a sibling namespace.
Any cross-team mechanical dispatch needs a separately admitted exact target.

## Integration order

1. Agree the exported original interactive/job/callback/sweep admission contract
   with the isolation owner. Reuse `TeamAdmission`, `assertTeamAdmission` and
   its fixed original-proof refresh; do not add a second trust authority.
2. Change the canonical remote cohort contract and ownership/natural keys.
   Quarantine old personal rows whose exact original team cannot be proven.
   Never assign the currently selected team, duplicate a row into both teams,
   or silently accept the old null-team shape.
3. Classify the eight Nessie tables and migrate composite ownership together
   with the isolation schema. Replace raw bridge clients and the old directory
   lookup with the admitted facade and fixed callback continuation.
4. Apply equivalent verified transaction authority at Remember's database
   boundary. HTTP delegation remains independent of SQL proof. Fixed maintenance
   authority cannot be obtained by setting a flag or constructing a tuple.
5. Update shared deep.agent contracts and exact dependency pins; verify both
   local and remote consumers. Keep PR 1052 draft until the combined gate passes.

The confirmed runtime exports are `currentTeamAuthority`, `freshTeamAuthority`,
`withTeamAuthority` and `withoutTeamAuthority`. `getPrismaClient()` provides the
serving facade. HTTP routes install the original frame. An in-flight remote
callback retains that same branded admission, checks it before and after every
external await, and refuses another person/team/source/generation. A durable
configured job uses canonical original source references and
`authority.runWithFreshClaimAuthority`; an actor snapshot is attribution only.
Interactive source grants retain their original SID and selection generation;
configured grants retain their original source and current queue claim fence.
Neither branch becomes a fabricated human session. The exact prerequisite
`16aeac149` is integrated and pushed as merge `f2d932479`; the memory changes
remain separate from that merge. Query-only capture hooks retain the scoped
transaction client's restricted surface.

Reserve an append-only learning correction after the memory producer
`20260930170000` and the frozen isolation compiler dependencies. Do not copy a
whole catalogue snapshot or widen runtime privileges/fingerprints to admit new
tables. Until the prerequisite branch is integrated, code that requires these
exports cannot be claimed compiled or isolation-tested in this worktree.
The cross-replica continuation seam is specified in the separate
[approved AUTH220 boundary](2026-09-30-original-learning-callback.md).
Its local continuation now passes actual-source proofs; expiry pruning and remote transaction authority remain coordinated gates.

## Acceptance evidence

Use one subject who belongs to A and B, including an organisation administrator,
and the same agent identifier where the schema permits. Seed personal and shared
records in both teams. A must expose only A through inventory, guessed IDs,
pagination, ranking, materialisation, edit, Forget and dependent guidance. After
an actual verified switch, B must expose only B. A private source or destination
in B remains unavailable during A even when that subject may otherwise read it.

Restricted-role PostgreSQL tests must deny forged scope settings, a forged
maintenance flag, retained/replayed assertions, changed backends/transactions,
revocation between statements and retries on a pool of size one. Positive
same-scope nested transactions and exact-target callbacks/jobs must still work.
Test delayed correction, worker restart, later model/provider output, compaction
and resume against revoked or switched original authority. Test that deletion,
tombstones, receipt recovery and processor consent cannot cross teams.

The existing 2,515 worker checks, focused learning tests and controlled headless
Memories flows are useful regression evidence. They do **not** establish these
new isolation guarantees or live remote pairing. Add this suite before removing
the draft gate; production promotion and real provider proof remain separate.

Review proof on 30 September: an isolated, freshly migrated Remember fixture
under `app_runtime` exposed an A personal revision to the same subject with
`app.learning_team = B`. Changing the subject to another person hid it, but
setting `app.learning_maintenance = true` exposed it again without a verified
maintenance capability. The fixture was dropped; this is a reproduced branch
database weakness, not observed production exposure. The artifact explicitly
reports `securityGatePassed: false`.

The memory task separately tightened the personal source/destination and
processor audience checks. Its memory package suite passed 65 checks and the
API learning suite passed 21, with no skips. These exercise same-team positives,
private sibling-team denial and signed callback exclusion. They do not repair
the remote SQL weakness or certify the pending eight-table integration.

## Current source checkpoint

Remember `af6486ab` requires exact personal/shared teams and exposes a product
`beforeResult` guard after the full response body and canonical output are
parsed. Nessie installs original-authority revalidation there, closing the gap
between arrival of HTTP headers and a delayed body. Callback decisions refresh
the same original authority after source/processor work and compute expiry
after that wait. No callback reconstructs an admission from stored actor JSON.

Same-team summaries carrying another person's or an unknown private author are
refused for personal recall/admission. Channel basis restrictions require
matching immutable private lineage. The exact-team comparison precedes source
graph evaluation, including requests with no evidence. Read permission and
processor consent cannot transfer a private source audience.

Personal configuration now names a team explicitly in its query, write and
read/write cutover gates. UI query caches include the person, organisation,
team and session. Changing that identity remounts the memory pane, closing its
editor and dropping selected content. Both scopes filter the exact external
team; all seven personal descriptions identify the selected team. These are
source/UI changes on the draft branch; they require the coordinated SQL
correction before actual configuration writes are released.

Current focused evidence: 14 original-authority/source/client tests, 518 schema
tests and all seven translation locales pass without skips. The shared client
passes 7 transport/contract tests; deep.agent passes full lint, build and 191
tests without skips. The headless 1280×900 and 390×900 controls evaluations pass,
including switching teams while a personal editor is open. They use controlled
HTTP/session fixtures; they do not prove UOA switching or restricted SQL.
The full worker rebuild completed 28 dependencies, then stopped on five
separately owned MCP foundation type errors (awaited channel predicate, retired
Team relation and team-scoped OAuth unique selector). Admin type checking and
focused source lint pass. A clean isolated Git consumer of deep.agent
`d330b6a` prepares its pinned transitive packages and preserves both the required
personal team and final result guard. No production pairing was configured.

## Scoped storage checkpoint

`20260930170030_learning_team_isolation` follows the actual learning table
producers. Its compiler extends only the eight approved model classifications;
historical compilers and migration bytes stay unchanged. Seven content tables
receive forced RLS, exact Team ownership, original private-person predicates,
immutable source/parent fields and composite native-parent references. Historical
rows remain sealed because actor or binding JSON cannot prove their original
admission. Active natural keys exclude sealed history. Native source events
must belong to the original stream's thread; a readable unrelated source cannot
substitute. Run pins derive the actual run's agent and current original person.
Shared configuration cannot publish a private Personal Assistant.

Fixture run, conversation and browser identifiers are explicitly named fixture
fields, without native foreign keys. They cannot certify a production run.
Callback replay accounting is broker-only metadata, unavailable to runtime ORM
or direct runtime SQL. Source-grant JSON remains private content; its original
authority metadata comes from the signed current transaction, never its JSON.
Generic runtime updates cannot reset a grant's check budget.

The entire lexical migration sequence applies to a new exclusive PostgreSQL
fixture. All five restricted serving-role and protected-catalogue checks pass.
The full database isolation regression passes 148 tests with zero skips; the
recovery case retains its ten-second transaction bound. An earlier timeout left
claimable fixture jobs, so the definitive run uses a new database rather than
mutating the queue or relaxing the limit. Seven additional actual PostgreSQL
learning tests pass with zero skips, covering Team/person
visibility, source-thread substitution, immutable proof/pin fields, private
assistant publication refusal, replay-table denial and committed session
revocation. These use actual local fixture sessions and restricted credentials;
they do not prove live UOA, historical personal-row recovery, the cross-replica
callback or remote Remember SQL isolation. AUTH220 and remote transaction
authority remain release blockers; PR1052 stays draft.

After dependency relinking, memory and its database/runtime dependencies pass
lint and type checking. The 14 focused memory boundary tests pass without skips.
Prisma generation, migration immutability checks, focused changed-file lint and
compiler idempotency pass. These results belong to this storage checkpoint, not
to the pending AUTH220 or live pairing path.

## Original-source callback checkpoint

The fixed AUTH220 continuation captures the original source inside the same
explicit admitted transaction as the immutable public learning grant. Private
metadata binds its UUID epoch, exact canonical binding, subject, outbound hash,
agent, destination, operation and expiry. The registered Remember signature
verifier supplies only a private service proof; actor JSON, a handle, another
session or a caller-selected tuple cannot mint content admission.

Only the closed broker consumes replay/check budget and returns the existing
original-source DTO. The existing Session/Job issuer independently verifies
live UOA authority before content access. Exact native configured source and
board-connection rows retain their original generation and are locked through
the frozen kind map. Their original credential/session dependencies, Boot,
lease and admission expiry are checked after waits and at deferred commit with
the database's current clock. Runtime roles get no replay/source-control CRUD.

After the narrow credential qualification prerequisite `20260930170035`, the
entire lexical migration sequence and all five restricted-role catalogue checks
pass. The actual API suite passes 24 tests with zero skips: two-replica replay,
ordinary outbound capture, source/claim replacement, Team switch, sign-out,
subject epoch, configured withdrawal, Agent and Voice credential positives,
native credential/installation revocation, natural Boot/Agent/Voice expiry
while blocked on the original native row, and delayed header/body revocation.
Concurrent evidence/cursor/original-queue capture and rollback are verified.
The focused memory lineage suite passes 11 tests; focused TypeScript and lint
pass. These are local restricted PostgreSQL proofs with deterministic UOA
responses and offline native credential seeds, not live pairing/provider proof.

The reviewed conditional publication criteria are fulfilled. Callback metadata uses
deliberate migration-only retention; a fixed original-sweep expiry pruner must
land before remote learning activation or agent deletion. Remote SQL remains a
release blocker and PR 1052 stays draft. No new user-facing callback screen is
needed: this is machine-only support for the existing Memories doorway.
