# Audit remediation delivery batches

Ondrej approved a limited number of coherent delivery PRs on 2026-10-15 so
independently verified work can reach CI and deployment before every finding is
resolved. This replaces the earlier requirement to wait for all assignments and
open one final PR per repository. The [canonical tracker](2026-10-14-astra-audit-remediation.md)
retains every issue and acceptance gap; extracting a batch does not close it.

## Delivery priority and next-stage plan

Ondrej's current priority is to merge completed work before starting the next
remediation stage. Finish coherent deliveries and their production evidence;
then use the remaining dependency and acceptance gaps below as the next-stage
plan. The N-56 counterevidence review was set aside for this delivery priority.
No new audit or rejected UOA execution is part of this stage.

| Completed-work delivery | Current state | Remaining delivery gate |
| --- | --- | --- |
| N-42 app recovery and selected-team probes, [PR1357](https://github.com/UnlikeOtherAI/Nessie/pull/1357) | Merged02:10:34Z as844aa5d5d3d868a1ef53a24a12f305ee02d7f8be after all12 required checks on exact14602ad78/tree280d4c963 and accepted scoped local proof. Actual parent Test116774535579 succeeded in CI38836820217. AutomaticDeploy38839069555 published all3 images; actual Hetzner116775597647 Deploy prebuilt images step succeeded02:18:05Z/job02:18:08Z on exact844aa5d5. Parent fetched exact main and verified deployed ancestry | None; retain evidence without polling or rerunning |
| N-37 connector descriptors, [PR1356](https://github.com/UnlikeOtherAI/Nessie/pull/1356) | Merged00:53:22Z as38f67cb479a709b99fd1b35eb62aa9159382b82a after all12 checks on exact66e4118/tree3d5 and accepted47/47/compiler/worker-build proof. AutomaticDeploy38832052742 published all3 images and its actual Hetzner116753884343 Deploy prebuilt images step succeeded01:00:56Z; fetched exact main ancestry verified | None; retain evidence without polling or rerunning |
| Six earlier PRs 1335/1337/1341/1343/1344/1345 | Merged and production-confirmed | None; retain evidence without polling or rerunning |
| Skills verification PR1347 | Merged7ae3684ae; main CI passed and automatic Deploy38801672432 published all three images and deployed exact7ae to Hetzner at20:32:51Z; fetched main ancestry verified | None; retain initial skipped wakes and accepted evidence without polling or rerunning |
| N-29 live entitlement cache reset, [PR1352](https://github.com/UnlikeOtherAI/Nessie/pull/1352) | Merged22:07:17Z as7b02c1b13d38f3ee0bc9e08800b83d58d3ddc4e8 after all12 required checks on exact080231233/tree d1feb94d4. MainCI38814901650 and automaticDeploy38816071922 succeeded; actual admin/app/web publication jobs116701040591/116701040620/116701040885 passed, and Hetzner116702423504 Deploy prebuilt images succeeded22:24:58Z on exact7b02. Parent fetched exact main and verified deployed ancestry | None; retain initial skipped Deploy38814901637 and accepted local/CI evidence without polling or rerunning |
| N-38 dashboard request typing, [PR1354](https://github.com/UnlikeOtherAI/Nessie/pull/1354) | Merged22:58:23Z as73a3467756995e59bfe0101afef98ccec5b14f36 after all12 required checks on exact1736bad7a/tree d5960d3a9 and accepted local compiler proof. MainCI38820648599 and automaticDeploy38823097091 succeeded; actual web/admin/app publications116724220403/116724220477/116724221099 passed, and Hetzner116725458844 Deploy prebuilt images succeeded23:29:57Z on exact73a. Parent fetched main795189774 and verified deployed73a ancestry | None; retain initial skipped Deploy38820648705 and accepted local/CI evidence without polling or rerunning |
| Admin N-27/N-28/N-32/N-33/N-35/N-36, [PR1350](https://github.com/UnlikeOtherAI/Nessie/pull/1350) | Merged21:10:17Z as ec1ddd69b9f58d3fa2496fd1841cf6bc2e17b73a after all12 required checks passed on exact9ea65af85/tree59d024c14. MainCI38807802183 and automaticDeploy38809190722 succeeded; actual admin/app/web publications116677929737/116677929833/116677929898 passed, and Hetzner116679629139 Deploy prebuilt images succeeded21:29:26Z on exactec1. Parent fetched exact main and verified ancestry | None; retain initial skipped Deploy38807802119 and accepted local/CI evidence without polling or rerunning |

The Admin batch covers stale project visibility, model/unknown remote images,
rapid board bindings, discarded patch rollback, announcement embed CSP and
newsletter edit/undo serialization. N-28 includes its direct ChannelMessageBody
human-author guard so legitimate human image sharing remains usable. Preserve
the exact structural author relationship and existing main contract; no new
UOA reader, grant or profile consumer belongs in this extraction.
The source and focused fixtures are reviewed and integrated. Final browser
verification passed and every allocation ended with explicit all-child release.
The earlier runner line-wrap correction preserved behavior. The subsequent
typed fixture correction retains the literal IDs and corrects local auth to its
existing schema contract; it does not alter product source or browser assertions.
The initial typecheck predates that fixture declaration; the corrected frozen9ea
now has its own normal Admin typecheck pass after parent review, clean pushed
freeze, prior all-child release and fresh combined Maxis/Fedora capacity.
Parent verified the new raw evidence and final release. Passing browser/unit/
renderer proof was retained without repeats; no further runtime is allocated.
Original fixture and CI failures remain in the
[delivery guide](../testing/admin-mutations-delivery.md). Prior broad passes
remain evidence for their original trees. Already-identical N-59
production source and its passing checks are outside this batch.

After these deliveries, reconcile the remaining completed canonical changes
against actual main, component by component. Deliver additional independent
groups with their complete producer/consumer dependencies; record precise
holds for anything that cannot be extracted coherently. A partial checkpoint
or old passing tree is not evidence that the complete canonical branch can ship.

All twelve submitted batches are merged and production-confirmed.
N-29 is the first additional delivery from the next-stage reconciliation;
overall remediation remains open. The next-stage output is
a scoped delivery list for remaining completed canonical changes, with each
item's exact source, missing acceptance check or upstream prerequisite. Parent
starts with source-only reconciliation of one existing component/checkpoint;
independent coherent groups proceed through the same local/CI/production gates.
Held groups retain their precise prerequisites and receive no runtime allocation.
This is reconciliation of existing work, not a fresh repository audit. Keep
issue-level closure separate from merged batch counts; the tracker remains105
findings,2 closed and103 open.

N-42's source reconciliation below found its original fairness loop and tests
already on main, with a remaining saved-actor and selected-team recovery group.
The bounded source/test checkpoint is now reviewed and frozen as recorded below.
The corrected delivery has accepted local proof and all runtime is released.
[PR 1357](https://github.com/UnlikeOtherAI/Nessie/pull/1357) is merged and attached
as844aa5d5d after all twelve required checks passed on exact14602ad78.
Automatic production promotion is confirmed; retain the accepted local and CI proof.
Preserve newer main contracts and do not repeat completed comparisons.

N-40's bounded source comparison is complete as recorded below. The existing
Identity owner's source/test checkpoint is reviewed and frozen at f7683117b9,
with the same revision pushed on the parent delivery branch. Migration-ledger
and generated-client compatibility remain unverified; no runtime or migration
execution is allocated. Read-only prerequisites now identify the exact database gap.

| Next-stage work | Prerequisite and expected result |
| --- | --- |
| Remaining canonical acceptance | Identify the actual remaining source delta after delivery, retain later contracts, and run the missing changed-component checks; include a normal worker build when worker inputs change. Broader combined runtime remains unrun. |
| Identity/profile and membership retirement | Accepted matching upstream endpoints and migration/writer/invalidation contracts must precede dependent consumer cutover. Preserve stable product references and genuine local installations. |
| Agent Store moderation display | The product decision is approved; implement and accept the technical purpose, reviewer-entitlement and organisation-policy contract before its consumer. Organisation ownership/operator status is not substitute authority. |
| Historical N-14/N-16 recovery | Obtain trustworthy evidence of the original actor or a specifically authorized recovery flow; do not manufacture an actor or hand-edit stuck records. |
| Remaining finding disposition | Review N-56/U-36 counterevidence and reconcile U-05's actual attempt-counter implementation/proof. Preserve the mismatched historical note and keep the finding open meanwhile. |

### Source reconciliation: N-40 voice-device authority

At canonical `3da49f84883a7428ca97cc47429b82eb56136e0d`, parent compared the
recorded identity series `1dcf18c587034d6b61f70211ef2c174de2c7d6d1` / base
`b65ad07d9a74ef3954575faa82902cf99fa3f07e` with deployed main
`844aa5d5d3d868a1ef53a24a12f305ee02d7f8be`. The recorded and current credential
blob is `cc3e42dae353332d8c3d7986a96e860082a7ae1f`; main is
`27c4c8fb61df82ccfaa0b34a37ab6d5c32d4edb9`. This is remaining source to deliver.

The bounded production scope has ten paths: the voice credential service and
enrolment caller; only voice error mapping in the global auth hook; the
VoiceDeviceCredential schema field and existing immutable
`20261014123000_voice_credential_subject` migration; selected-team admission;
API request authorization; team-admin's organization-role reader; runtime's
authorization-error classifier; and voice-conversation reply propagation.
Original subject/team/epoch is captured at mint and preserved at rotation.
Bound credentials without original proof require signed-in WebView reprovisioning;
mutable account links never supply missing provenance. Valid local pairing remains.

The new helper's current blob `11d9d2fac67170a1df036b1b171eed40db8ea60a`
differs from the original only by an optional team input type. Include its
externalTeamIds producer chain. The existing `/org/me` contract supplies the team
array already consumed by main's live-entitlement reader; no new endpoint was
identified. This source comparison does not claim live upstream acceptance.
The migration blob is `e5df2d59ce9e746b190ca3b393a3c429719560a6`; main lacks it.
Migration compatibility and legacy reprovisioning must be accepted before delivery.

Main voice-session `43c8e8e89e47c8de1fa2847b97de24cb12297f4c` and Ledger client
`c2b852a51553fdf85c2dfdf32758b5467ba832df` match canonical. Preserve their original
call identity and signed delegation. Main disclosure readers already accept the
selected team and original identity; carry the existing reply caller's two lanes.
Exclude canonical profile/projector replacements, voice-tool idempotency changes,
the global hook's agent-credential hunk and runtime's unrelated PATCH verb addition.

Missing exact assembled-tree proof includes legacy/malformed provenance, rotation
and link drift, live role and selected/sibling/absent team checks, local pairing,
actual voice-hook retryable 503/recovery versus 401, classified 400 errors and both
reply disclosure lanes. Reuse focused credential/reply/authority tests and normal
compiler prerequisites; retain historical identity156 evidence without repeating
that broad gate or claiming it proves this new tree. No live UOA/provider proof.

Existing Identity acknowledged the clean, runtime-free owned worktree
`.worktrees/sol-audit-fixes-identity-20261014` and separate
`fix/sol-audit-voice-authority-delivery-20261016` from exact844aa5d5, preserving
all prior branches. Preparation is source/test/guide/self-review only, with each
checkpoint committed and pushed. No compiler/test/build/install/generation,
migration/DB/credential read, provider/UOA, browser/native/server or capacity work
is allocated. Parent reviews the pushed exact manifest before any later allocation.

### N-40 reviewed source/test freeze

Identity pushed cfcb53333b1939f45e61b374447c013bce41eb58 and native-reference note
b2b75a1d5d18ad7d001e54a52c7a45c1257ed89b. Parent reviewed their 24-path manifest
(ten production and fourteen support paths), preserving main Ledger/session,
read-model/voice-tools and immutable migration e5df2d59ce9e746b190ca3b393a3c429719560a6.
The optional typed authority seam is registration-scoped and passed only to the
real voice verifier; its production default and the agent path are unchanged.

Parent requested atomic own-success fixture cleanup and concurrency one.
Corrected f7683117b9b513d2107c47b3a6e2d70a79314244, tree
6bdf18b0a84fec2bd8bcff4b143450c641057389, changes only fixture and guide
(11 additions/eight deletions) from b2b75a1d5; all production blobs are unchanged.
The same freeze is pushed on fix/sol-audit-voice-authority-integration-20261016.
Reviewed support and the narrow hook seam are integrated here, preserving later
canonical tests/contracts; the main-only focused-gates index stays delivery-only.

Focused source covers original proof/rotation/link drift, legacy reprovisioning,
live role and selected-team membership, local pairing, real hook503/recovery/401,
known auth400 classification and both reply disclosure lanes. Native source
shows503 avoids credential-dead refresh; no automatic retry or native runtime
proof follows. See [voice authority](../testing/voice-authority.md).

Historical Identity records name nessie_documents_delivery_20261015 with
605/605 matching migrations on f72373b74 and an earlier client generated on68394420c.
That tree lacks this voice migration; client records prove other fields only.
These records establish neither current database exclusivity nor current schema.
Next is a separately allocated read-only migration-ledger/checksum/client
comparison against the exact freeze. Any later deploy/generation must be explicitly
scoped after that result; no database mutation, new database, migration,
generation, compiler or test is authorized by this record. Actual gate/lint/
compiler/runtime acceptance remains unrun; evidence, failed rows and UOA holds remain.

Read-only preflights confirmed the owned client lacks the voice field and the
existing isolated DB is missing12 of source617 migrations, including that column.
All605 existing checksums match; no extras, unfinished records or foreign sessions.
Parent verified all14 artifacts and accepted releases02:51:16/31 and02:56:05/19;
all Nessie runtime is released and no rows/schema changed. The proposed next step
is one new empty isolated verification DB, preserving605/606/611 and failed rows.
The explicit no-new-DB/migrations restriction requires a human exception before
creation/migration. Full scope is in [the reviewable proposal](../testing/voice-authority.md#proposed-isolated-verification-awaiting-the-requested-exception).
No approval, generation, migration, gate or PR is inferred from this record.

### Source reconciliation: N-42 app recovery and selected-team probes

Parent compared canonical `a8eef2db0c887cf7fce81b1545e0110fbd98cdaa` with
fetched main `38f67cb479a709b99fd1b35eb62aa9159382b82a`, starting from the
recorded recovery sources `cdd436032525b927eef16c76384a15c4155ae117`,
`25484382b2c1f00204b7ca948a9aa393d2d80e7f` and selected-team correction
`973db15b59258ea96540b88ebb2e4a6718ec0d06`. Only this component, its direct
receipt/credential dependencies and the recorded focused tests were compared.

The complete `sweepAppConnectionContinuations` implementation matches main
(1,082 characters after LF normalization). Both existing fairness tests are
byte-identical: `app-connection-sweep-boundary.test.ts` blob
`7574469cd2b7bd247c0b55768277fbc8f84a8f46`, and
`app-connection-sweep-postgres.test.ts` blob
`6334805b7c3b8ed8b566fcc3dd3195710cfdcd73`. Main already has their normal
`test:app-recovery-sweep` task. The accepted two-case real-checkpoint proof at
`116227dacab579060f36c77eaed686167c1f97e2` remains historical evidence;
no additional fairness implementation or repeated fairness gate is needed.

The remaining coherent source group has twelve production paths:

- API services: `app-connection-recovery-state.ts`,
  `app-connection-recovery-actions.ts`, `app-connection-request-presenter.ts`,
  `app-connection-continuation.ts`, `app-connection-client-actions.ts` and
  `app-connection-request-actions.ts`.
- MCP management: `src/mcp-instance-testing.ts` and `src/apps/app-connect.ts`;
  their API route caller is `api/src/routes/mcp/instances.ts`.
- Worker callers: `worker/src/run/pa-tools/connector-runtime.ts`,
  `connector-provisioning.ts` and `connectors.ts`.

These changes reject absent selected teams, check saved human authority and
thread/routine team membership before recovery disclosure, prepare remote
reads before claim/grant locks, and pass the admitted selected team through
repair, Apps, manual and worker probes. Subject/binding/epoch checks consume
an opaque receipt under the locks. Existing no-team credential ordering and
user-owned OAuth behavior must remain unchanged.

Main already exports `prepareUoaEntitlementRead`,
`resolveLiveEntitlementDecision` and the prepared dependency type. Its
`mcp-credentials.ts` is byte-identical to canonical, blob
`3cabf0b673f1b413d008b7d632563eba01fdb79b`, including selected-team and
expected-instance-scope support. No new upstream endpoint or identity-store
prerequisite was found for this scoped group. This does not accept the held
UOA writer/avatar/migration work or claim live UOA integration proof.

Extract individual reviewed changes, not whole canonical files: retain main's
normalized selected-team/role handling in masked-secret submission, its newer
route scope comments and document path, and its current grant transaction
implementation. The continuation's receipt preparation is in scope; the
separate canonical grant-helper/readiness rewrite is not. Preserve main's
runtime error classification; the recovery gate refuses both denied and
unavailable decisions, so that separate canonical change is not a prerequisite.

Exact assembled-tree acceptance remains missing. Retain the historical
corrected API9/9 and MCP11/11 results as evidence for their original trees.
The new focused API gate should select only recovery authority and the existing
real-PostgreSQL recovery case: stale role, changed epoch, revocation, outage and
retry, missing proof/team, sibling-team refusal and exactly-once catch-up.
Keep the existing MCP instance/probe cases, including effective-user OAuth and
selected/absent/sibling team credential selection. Carry a focused worker
caller check for team propagation, then normal API/worker typechecks and an
actual worker build through their usual Turbo prerequisites. No unrelated
Designer/spreadsheet suite or already-passing fairness repeat is requested.
All future runtime requires a reviewed clean pushed freeze, explicit prior
release and fresh combined capacity. No runtime, source extraction or new PR
ran during this comparison; N-42 and broader canonical acceptance stay open.

### N-42 reviewed delivery freeze and focused allocation

Parent reviewed owner commit `c94c041064cf934d851526094f1b6f9e0d32a227`,
tree `8699cdfb888ecfe60e57feed42fd1f637adec51b`, directly based on
`38f67cb479a709b99fd1b35eb62aa9159382b82a`: 23 paths, 549 additions and
51 deletions, comprising the twelve production paths above and eleven support
paths. Parent pushed the identical revision on
`fix/sol-audit-app-recovery-integration-20261016`; no PR is open yet.

Independent parent checks confirm that only receipt preparation/propagation
changes the continuation, six direct dependency/fairness blobs still match main,
and the authority/probe test sources match their recorded canonical versions.
The PG fixture adds the sibling-team assertion, registers teardown before setup,
retains failed rows with fixture IDs, and always disconnects. The worker test
exercises the actual connector-test caller through credential resolution and
stops at a controlled secret boundary. Provisioning has source review and
planned compiler coverage only; no provisioning runtime claim is made.

The reviewed PG fixture, worker test, focused task registrations and guides are
integrated here without replacing later canonical production contracts. The
main-only focused-gates index stays on the delivery branch. All new-tree runtime
acceptance remains pending; historical passes are not substituted.

Fresh capacity at 01:37:17-19 UTC: MAXIS 26.28 GiB free, CPU 2%; Fedora
9,504 MiB available, 5,787 MiB free swap, zero CPU/memory/IO pressure and 100%
sampled idle. Prior all-child releases are accepted. The same Boundary owner
received one allocation for normal `test:app-recovery-delivery` on API/MCP/worker,
then normal API/worker typechecks only after passing tests, concurrency one and
5 GiB heaps. Verify the actual worker build through API's usual prerequisites.
Start acknowledgment confirms the exact clean pushed freeze, old owned roots
and wrappers absent, prior observed identities gone and original SSH/listeners
preserved. The first-attempt outcome follows below.
Stop on first failure, preserve artifacts/failed rows, then prove all-child
release. No fairness repeat, live UOA/provider work, new database or migration.
The blocked UOA reservation remains unchanged and N-42 remains open.

First-attempt outcome: the worker build failed TS2345 on the no-team fixture's
plain-string organisation ID. MCP's unchanged component passed 11/11; API/PG,
worker cases and typechecks have no acceptance. Parent reviewed guide-only
`f742ed699308ca1c11e85656c53006d0a2783ecc`, verified all seven artifact sizes
and hashes, and accepted all-child release at 01:40:14/follow-up 01:40:32 UTC.
See [the retained failure](../testing/app-recovery-delivery.md#first-allocated-attempt--blocked-in-worker-fixture-compilation).
The same owner has source-only authority to use the fixture's already branded
organisation ID. After reviewing that freeze and fresh capacity, run only missing
API/worker tasks and compilers; preserve MCP's pass for unchanged inputs.
That first allocation ended without a retry; API never created PostgreSQL rows.

Corrected freeze `14602ad788d4780a2cfa84c4ed9eb5c8774a2c4b`, tree
`280d4c963c606a6863bca3a521751620d775dd3f`, changes only the branded
worker fixture field and guide (17 additions/one deletion). Parent reviewed it,
fast-forwarded/pushed the identical delivery branch and integrated the correction
here while preserving the separate failure guide. All production and MCP inputs
remain unchanged, so the MCP 11/11 pass is retained without repeating its task.
Fresh capacity 01:45:29-30 UTC: MAXIS 25.60 GiB free/CPU 2%; Fedora 9,505 MiB
available/5,787 MiB free swap, zero pressure and 100% sampled idle. A separate
allocation to the same owner selects only API/worker tests, then conditional
typechecks and actual prerequisite worker build. START acknowledgment confirms
the exact clean freeze, prior owned roots absent and original SSH preserved.
The accepted results and release are recorded below; broader acceptance is not claimed.

### N-42 accepted local proof and PR 1357

[PR 1357](https://github.com/UnlikeOtherAI/Nessie/pull/1357) is MERGED/ATTACHED from
`fix/sol-audit-app-recovery-integration-20261016`, frozen exact
`14602ad788d4780a2cfa84c4ed9eb5c8774a2c4b` / tree
`280d4c963c606a6863bca3a521751620d775dd3f`. The twelfth actual submitted body
is preserved as `.codex-pr-app-recovery-body.md`; production is confirmed below.

Parent accepted API 5/5 (including real PostgreSQL recovery, sibling-team refusal
and exactly-once catch-up) plus worker 2/2, zero failures/skips/cancellations:
37/37 Turbo tasks, 34 cached, 38.633s. MCP's 11/11 unchanged-input pass is retained
without repetition. Normal API/worker typechecks passed 36/36, 33 cached, 1m22.75s.
Worker build actually ran as API's prerequisite, cache miss `ee8147fa0aa36b44`;
actual compilers were MCP `6b30d38b5a5a4b24`, worker `d24c353d507e0371`
and API `869afaca5fad29fc`. Provisioning remains source/compiler coverage only.

Parent independently matched all nine raw artifact sizes/hashes, manifest
1,432 bytes/SHA-256 `9f348015aed8e98bcb60bd9cfe54cd4c35cc2734b4a653fe04cd10ffa6896661`,
and read raw passes/results plus explicit all-child release at 01:49:10 UTC,
follow-up 01:49:39 UTC. All 24 observed identities were gone, roots/wrappers and
remaining/listener arrays empty; original SSH identities/listeners remained.
Reviewed guide-only `7a9f9acd6f2532916882606c386e4b20ce31e235` was integrated
without deleting the first failure record or moving the delivery head.

Parent delivery CI `38836820217` and Desktop `38836820048` succeeded on exact146.
The actual parent aggregate Test `116774535579` succeeded at02:10:07Z after all
eight test legs passed. Parent freshly verified all twelve required current-head
checks and the unchanged OPEN/MERGEABLE head, then merged at02:10:34Z as
`844aa5d5d3d868a1ef53a24a12f305ee02d7f8be` in the same turn. Fetched origin/main
was this exact merge and its ancestry check passed. No owner duplicate was used.
Automatic Deploy `38839069555` succeeded. Actual admin `116774781666` and web
`116774781668` publication steps/jobs passed at02:11:23Z and02:11:25Z; app
`116774781683` passed its publication step at02:13:50Z and job at02:13:53Z.
Actual Hetzner `116775597647` explicitly deployed the exact merge844aa5d5:
`Deploy prebuilt images` succeeded at02:18:05Z, job at02:18:08Z. At02:20Z parent
fetched exact origin/main844aa5d5 and verified deployed ancestry. All Nessie
runtime is released; no completed CI/deploy poll, passing repeat or new allocation
is needed. N-42 and broader remediation remain open; the next source-only scope
is N-40 as described above.

### Source reconciliation: N-41 shutdown barrier

Recorded integration `c8c8e4309210397b0f9b79a7dbb0e0bbdf505365` (owner
`9e7ecc595`) was reconciled at canonical
`8910a3a3ee3fbdc1e39e47e4a424ef9a5a0aed1b` against fetched main
`38f67cb479a709b99fd1b35eb62aa9159382b82a`, limited to the four recorded paths.

| Path | Identical canonical/main blob |
| --- | --- |
| `api/src/services/maintenance-timers.ts` | `34cbc530297ce37f0709df2d59b1293085ed353d` |
| `api/src/services/api-maintenance.ts` | `b2965823549d61ed8f5543d8d4651d76ba12167b` |
| `api/test/maintenance-timers.test.ts` | `ae6473dc455eefcf792889ed10d95c4b1ca7bc02` |

The complete maintenance-stop registration and shutdown-handler blocks in
`api/src/index.ts` also match exactly. Whole-file blobs differ: canonical
`4da920640b11e075c0e106c7ffb627edec0a30df`, main
`3a7a600f740141436f5ce7b01ff6a667dbdeb535`. Those differences are main's
`clientsIdentityOperation` import, return value and embedded-worker argument;
preserve that newer main contract rather than copying the canonical file.

The existing focused tests cover waiting for an active body, preventing overlap
and later ticks, and independent expiry while recovery is active. Their historical
pass remains in [workflow recovery](../testing/workflow-admission-recovery.md).
This source comparison does not establish fresh whole-process shutdown-deadline
or idempotent-recovery acceptance. N-41 remains open; no new PR, runtime
allocation, repeated test or source edit is needed for this reviewed scope.

### Source reconciliation: N-30 standalone document consumers

The recorded checkpoint is `55539dad762e07038b5870af154cab98d6e38c93`
(owner source `9c3cd57d5`). At canonical `d66bec7277f75c7885a0f975b846c0a703a7d57c`,
parent compared only its two recorded owning files with fetched main
`7951897749ead23e79833cfa56e5cf9d60d0e5fe`. Both files are byte-identical:

| Recorded owning file | Blob on both canonical and main |
| --- | --- |
| `admin/src/pages/DocumentWindowPage.tsx` | `c44dd088e3df111bcc6c7e2acca07f924d48dea0` |
| `admin/src/components/features/knowledge/KnowledgeWorkspace.tsx` | `a11a206e88235ce8bd265d6a72dd6ccdf22168dc` |

There is no remaining source delta to extract from these files. The earlier
documents delivery and its accepted evidence remain preserved; no additional PR,
runtime allocation or repeated check is needed for this reconciliation. This
does not reassess every N-30 acceptance criterion or close its issue row.
Continue with another existing checkpoint from the remaining source plan.

### Source reconciliation: N-31 partial creation and publication recovery

The recorded checkpoint is `55539dad762e07038b5870af154cab98d6e38c93`
(owner `9c3cd57d5`). Parent compared its recovery component at canonical
`4eeccb08b990e048c7426e0be5de4f8741478eb5` with fetched main
`7951897749ead23e79833cfa56e5cf9d60d0e5fe`. The `savePage` block and
`useRecoverKnowledgePageCreation` hook are identical. The complete
`recover-page-creation.ts` module is identical after accounting for main's
existing `lib/draft-storage` import instead of canonical's older navigation path.

| Compared path | Canonical blob | Main blob |
| --- | --- | --- |
| `admin/src/components/features/knowledge/useKnowledgeMutations.ts` | `4ab82a2f515743697dac94c0863840f3955679b8` | `25a664833941e50c0c4ade80bdb2579d2c360fac` |
| `admin/src/facades/knowledge/hooks.ts` | `b79989138be229f38f20c05894fc95982f030ffe` | `85a568fedbc24034f9b8681b6d0c99d95e2e597b` |
| `admin/src/facades/knowledge/recover-page-creation.ts` | `b4e41673b49f70313bf3353cfda3c7a200a2718c` | `e88d3523f5b529be8d929de84dcf262f47a2727b` |

Five direct editor/recovery dependencies are also byte-identical: `recoverable-page-save.ts`
(`5ef7ff414`), `page-save-attempt.ts` (`bf2c1fa33`), `KnowledgeEditorPane.tsx`
(`0115e1005`), `PageEditor.tsx` (`abc39501e`) and facade
`page-creation-recovery-state.ts` (`36d608ea3`). No N-30 comparison was repeated.

There is no additional N-31 recovery implementation to extract from this scope.
Preserve main's storage-layer imports, required publication `expectedVersionId`
and page visibility/provenance fields; copying these canonical files wholesale
would remove those newer contracts. These differences are not an undelivered
recovery fix. Earlier documents delivery evidence remains intact; no additional
PR, runtime allocation or repeated acceptance check is needed for this source
reconciliation. The N-31 issue row remains open. Next, reconcile the existing
N-37 connector descriptor checkpoint from its recorded paths and dependencies.

### Remaining delivery: N-37 persisted connector descriptors

The complete source, failure, accepted-proof, merge and production record is
preserved in [delivery history](2026-10-15-audit-delivery-history.md#remaining-delivery-n-37-persisted-connector-descriptors).

### Delivered next-stage component: N-38 dashboard request typing

The complete source, acceptance and production record is preserved in the
[delivery history](2026-10-15-audit-delivery-history.md#delivered-next-stage-component-n-38-dashboard-request-typing).

### Delivered next-stage component: N-29 live entitlement cache reset

The complete source, acceptance and production record is preserved in the
[delivery history](2026-10-15-audit-delivery-history.md#delivered-next-stage-component-n-29-live-entitlement-cache-reset).

## Current follow-up: independent Skills publication and access verification

After Ondrej challenged the blanket stall, parent checked only the remaining
Skills browser journey and its producers/consumers. Its controlled local-superuser
transport and existing Skills route/facade contracts allow independent browser
verification; this supplies no live UOA, PostgreSQL or provider acceptance.
Reviewed/pushed841ca4cf77747959d5a9f2341195336fac7eeebb, tree
a92acc4919cec066447698cd954f6b2ab71dba6d, on
`fix/sol-audit-skills-verification-20261015` starts from main0d15000da.
Only the runner and guide change: an explicit publication/access mode skips the
accepted introduction/save-ownership portion, while success messages name actual
scope. Original remaining assertions and default full behavior are preserved.
Node syntax and diff checks passed. Canonical integrates the same runner with
targeted documentation, preserving its later identity fixtures.

The existing Admin owner START ACKed the exact clean/pushed tree in its original
worktree on `fix/sol-audit-skills-admin-verification-20261015`, with zero prior
owned runtime roots and5584/5585 listeners. Prior ALL-CHILD releases and fresh
19:52:21Z combined capacity preceded the sole browser allocation. Run only the
unrun1280/390 authoring/history/publication/access portion with normal Vite,
headless/max5120, existing dependencies and unique external evidence. No install,
build, DB, UOA, passed-suite repeat or production source change is allocated.
Stop on first failure; preserve logs/screenshots and release owned children.
At allocation, results and final release were pending. All six prior PRs remain delivered; this
follow-up does not close whole issues or accept broader canonical runtime.

The focused journey subsequently passed at both widths with exit0 and all24PNGs
inspected. Parent verified all27 artifact lengths/hashes, raw log, in-run
health200/@vite/client and explicit19:55:54Z release (owned/listeners/gateWindow
all empty), and sampled phone History/revocation plus desktop conflict/endorsement.
No retry or product correction was needed. Evidence-onlyde3f8683c is reviewed,
integrated/pushed on the delivery branch; canonical takes the identical45-line
evidence addition as959e52bcc while preserving its existing guide.
[PR1347](https://github.com/UnlikeOtherAI/Nessie/pull/1347) is open/attached at
de3f8683ca6d4050b339bfa20061832e402159dc, treeb8baae238d99bbbe21f3a3b2b8d92fe8c3f36087.
At that checkpoint only runner and guide changed. The actual submitted `.codex-pr-skills-body.md`
is preserved alongside the six earlier bodies. Required current-head CI is
pending; merge when all12 pass, then verify automatic promotion. Runtime is
released; no passing local check repeats. Raw evidence and coverage limits are
in [the Skills guide](../testing/platform-skills-ui.md#focused-publication-and-access-verification-2026-10-15).

CI38798098591 subsequently failed Lint and Build on the inherited AGENTS.md
1006-line violation, before compilation. Parent reviewed main's existing
debe9bc13 correction and included its exact signpost consolidation in pushed
3da2cb4f83f37468af073de9219ed0a8e133c99b (tree
fc4ab0879664ac6652669f2200d3b1da328211e3). The normal markdown structure check
passes on this delivery branch; browser source and accepted evidence are unchanged.
The actual submitted PR body records the correction and current-head CI pending.
Failed Lint/Build job logs are preserved in the parent workspace as
`.codex-skills-ci-38798098591-lint.log` (SHA256
F78B45EB3DDAFE0C08724B051314B02671CF891619947A3FCD4B20C150AAB57F)
and `.codex-skills-ci-38798098591-build.log` (SHA256
83DEA679147E529CE97F7FCD0CCD37FBAA4261937FFEF07BB6D23B176670DCDF).
No browser, unit, typecheck or build was repeated locally for this docs-only correction.

All twelve required checks subsequently passed on exact3da2cb4f8:
CI38799299161 and DesktopCI38799299231, including aggregate Test116644977222.
PR1347 merged in the same turn at20:13:18Z as
7ae3684ae47ce9c641bc7cffc1c521253d15ddbb. Parent fetched main and verified the
merge as exact origin/main and an ancestor. MainCI38800179472 is running.
Initial automatic Deploy38800179451 passed gate116646860887 but skipped
actual publication116646987536 and Hetzner116646989085. Production remains
pending; follow the subsequent automatic promotion without manual dispatch.
The actual submitted Skills body records this merge and skipped wake.

## First delivery: workflow and continuation recovery

The complete original first-delivery record is preserved in the
[delivery history](2026-10-15-audit-delivery-history.md#first-delivery-workflow-and-continuation-recovery).

## Subsequent delivery: documents and dependent client recovery

Keep receipt/CAS/move/publication contracts, native creation and attachment
ordering with the existing Documents/Platform Skills editor recovery. This is
one dependency closure; neither a server-only nor frontend-only extraction
completes it. Other independent Boundary fixes can join only with their complete
existing consumers. Parent reviewed Boundaries `79e7dc422` and `96f00b2dd`, including the main publication/locking reconciliation and bounded document stream, and integrated them with the first batch evidence as `0e5be6be6a916a461d0f8876f45061f26db457e6` (tree `baad07504985e9e6c61cc935fac73140a7858e70`) on `fix/sol-audit-documents-delivery-20261015`. The unrelated copied ZIP hunk was removed. Original branches remain. Boundaries held the sole Nessie compiler allocation for the exact frozen parent tree, new isolated document-delivery database, focused API/knowledge task then API production-source typecheck; concurrency one/max5GiB, normal chains, fresh combined load and prior release recorded in the tracker. START ACK confirmed exact clean0e5/treebaad. All605 migrations passed; the focused gate passed46/47 (knowledge10, API36), with only stale publication revision incorrectly mapped400 instead of409. The original failed fixture and raw log remain intact. API production-source typecheck passed36/36; after explicit release, correction1f1765cbf repaired only the owning revision-conflict mapping. Parent integrated it, acceptedAdmin6a and first-PR fixture corrections on3ad2d301d/tree2e51d75453741c737d1cc544c49da35f2edf60fb. The corrected publication case passed1/1, zero skips, with the other six file cases filtered; no47-case/typecheck repeat. Parent verified its hash and explicit release, then accepted evidence95064955d and first-batch evidencec577 into docs-only combined37200527a/tree05bc7d93cd545cdfecc2df1a97e6829c489cfcfc. Runtime/test source remains identical3ad. The existing Admin owner received SOURCE/LIGHT implementation from exact0e5 in its original tree on `fix/sol-audit-documents-admin-delivery-20261015`; no browser/compiler allocation. Parent reviewed and accepted Admin6a2ae9f2e (41paths): shared Edit/History and save ownership, native receipt/CAS recovery, separate Skills recovery, the draft-storage layer correction and bounded actual publication/body-sharing proof sources. Current main contracts and later unrelated work are preserved. Consumer source is integrated. After fresh combined load and all prior children released, Admin START ACKed clean/pushed/frozen exact372/tree05bc with zero owned children/listeners. The serial gates passed38/38unit,9/9local component and11/11Admin typecheck, with zero failures/skips/cancellations. Parent verified raw hashes and explicit ALL-CHILD/listener release; accepted evidence1c5d06760 is pushed on the second delivery branch, with unchanged runtime/test source. After fresh combined Maxis/Fedora load, Admin START ACKed exact clean/pushed1c5/treed898 for serial browser journeys. The first1280 attempt stopped at immediate second-editor-reopen title assertion; mjs diagnostics then exposed an incorrect inline-attachment empty-state assertion and missing backlinks fixture read. Both failures, PNGs, hashes and explicit zero-child releases are preserved in documents-recovery-consumers.md. Reviewed8e91/dd85/dfc fixture-only corrections keep production and strict expected text/unexpected-request assertions intact. Combined secondparent efec46b0c/tree58aff69d81fdf88d6c67117f1078bd3b351d5b0c includes accepted first-batch newsletter correction/evidence. After Workflow release and fresh combined load, Admin START ACKed exactclean/pushed efec. Its1280 attachment/save/replacement assertions passed, proving the stored draft survives and passive hydration restores it; History stopped on a fixture locator. After explicit zero-child/listener release, reviewed9361ef013 fixes the real accessible name and awaits rendered currentversion/body. Parent secondbranch9361/tree892bed5ff7bb2fad3d88a0443f4c58530bd1df05 is pushed. Remaining1280standalone/390full/Skills browser proof is unrun: the next required combined-load check initially timed out over SSH; its delayed12:26:27Z result showed only211MiBavailable, all8191MiBswapused and load55.99 on6vCPU. No new runtime was allocated while the guest is under severe pressure. All Nessie heavy owners are released; firstPR CI continues independently. No VM/database reset or workaround was attempted. No compiler or passing gate repeat is allocated. After fresh combined capacity recovered, 9361 passed desktop standalone and the phone creation/recovery subsets before a responsive History locator failure. The fixture-only f494 correction reached the real overflow action without changing production or assertions. The remaining phone standalone and Skills ownership at both widths then passed, with all20 final PNGs inspected, both health probes and all raw hashes/releases verified. Evidence-only c9d0b098e was reviewed and pushed with source identical to f494. [PR #1337](https://github.com/UnlikeOtherAI/Nessie/pull/1337) is open and attached at c9d0b098e3698643bbb79f711a78738fc5709b8f, combining all90 server/consumer paths. Desktop38737215667 passed; CI38737215589 exposed one stale Admin draft-key source assertion and five provider fake-query failures in Test other packages (job116429739306). Parent reviewed both focused corrections and combined/pushed22bb91ad5; production is unchanged and both owner source blobs are exact. Exact frozen ownerf938/tree535 then passed provider10/10 and Admin1/1; parent verified totals, both raw hashes and explicit ALL-CHILD/listener/wrapper release. Evidence4aa and reviewed Boundarycfcc worker fixture corrections are integrated/pushed576022f9f. The worker corrections assert scoped sibling append and recognize the exact canonical page lock without changing production, conflict/blocking/version assertions or timeouts. After fresh combined capacity, Boundary STARTACK3d696d918 exactparent576/tree7e72 passed three worker unit cases and two real-PG publication orderings, zero skips; normalTurbo33/33 twice,28/32cached31.854/11.892s. Parent verified exact raw hashes,605 compatibility and explicit zero-child release. Evidence0c27eebde was reviewed/cherry-picked/pushed4a0120f0c; source is unchanged576. Final-headCI38741624204/Desktop38741624265 are pending; no passing local repeat or further allocation. Blocked UOA reservation stays unreassigned. Merge only after all twelve required checks pass. All other Nessie runtime owners are released. The broad Skills final console sentence is not a full publication/access claim; the actual setup and ownership-only coverage is documented. No original failures were discarded and no whole issue was closed.

Relevant Workflow donors include `dfd0dd8ef`, `43a23e727`, `1400b45ab`,
`20105af6c`, knowledge portions of `45bf4444a`, `7bd6c7726`, `bd6735b3b` and
`f5969b147`. Boundary native/attachment/receipt donors include `3a2d3765f`,
`c34b1448f`, core portions of `0d1bb8d03`, `cd086fe5d`, `1adb645a9`,
`1d4439493`, `f352f5cf1`, `7e80a88b8`, `4667d5f22`, `a4cf2ed2b`,
`7d81e59b5` and `f43437964`. Admin recovery donors include the coherent editor
and recovery portions of `55539dad7`, `a5ba20485`, `6866e72f6`, `ada76a6b1`
and `eeb24819f`, with evidence `927059233`.

Current main added publication provenance, published body sharing and
`expectedVersionId` in the normal publish menu. Preserve those contracts while
adding creation receipts, location CAS and delayed-save ownership. Main's
native writers take `lockNativePage` before `getMutablePage`; transplanting only
the latter risks inverted lock ordering. Copying the entire audit knowledge
snapshot would instead remove newer disclosure/publication features. Reconcile
the shared policy/page/attachment ordering while retaining reader serialization
and current public behavior. The assembled combination needs focused proof.

Admin fixture/task closure matters: final audit fixtures import later people
modes, and final `test:audit-admin` includes identity tests. Reconstruct the
earlier recovery fixture/task slice and preserve newer main additions rather
than copying either entire snapshot. The actual editor, standalone document
window, draft ownership and Platform Skills adaptations must travel together.
Existing controlled desktop/phone journeys remain valid evidence for their
original trees; add only checks needed for the newly combined publication,
body-sharing and recovery behavior.

N02 document streams can join this batch as a bounded original-proof/TTL/EOF
closure. Its donors `878c274c2`, `02abf84c0`, `73e90ca12` must not pull in
unrelated identity user/thread replay from whole realtime service snapshots.

First-batch production delivery is confirmed: Deploy38740280214 completed all three image publications and its actual Hetzner rollout of d4da0c8d318ac920d1feda8ac133f690920d22f6. The merged recovery batch843abfea0 is an ancestor of that verified main revision; no manual promotion was needed.

## Third batch: independent identity readers and product boundaries

Current delivery: [PR1341](https://github.com/UnlikeOtherAI/Nessie/pull/1341)
merged at 2026-10-15 16:30:08Z as
`746d139e8790fe48af7cda723482386f1d854a36`, after all twelve required checks
passed on exact3b415cabb. Parent verified the complete Windows job log: the
corrected named custody case passed within59 service tests, zero failed/ignored/
filtered. This automatic CI proof resolves the native acceptance requirement;
the local Maxis attempt remains blocked before Cargo and is not a local pass.
Full raw hash and original failure are in the native test guide. Main
CI38769527024 succeeded. Automatic Deploy38769526780 and38772661154 completed
successfully but skipped actual publication/deployment. The subsequent automatic
Deploy38773891919 failed its verified-revision gate after an operation-aborted
timeout; publication and deployment were skipped, so production is unconfirmed.
The bounded source-only diagnosis below preserves the next automatic promotion
as the recovery path. Preserve the branch and
failure evidence. The chronological checkpoints below retain their original scope.

Current delivery: [PR #1341](https://github.com/UnlikeOtherAI/Nessie/pull/1341)
is open and attached at a4841bde081e2a04b030d0e38da864191bc2a5ea,
tree2b789a27d6e89a9b0c474bb5b9bf47e734c2744d. Its61paths contain the complete
reviewed server/consumer scope. All local acceptance is complete: backend89
cases/actual worker build/API typecheck; Admin2unit/7localUI/typecheck; and
headless invitation6, announcement4named/null and2refusal cases. Owner inspected
all42PNGs; parent verified all52artifact hashes, sampled four desktop/phone
states and checked health/requests/actions. Runtime explicitly released with
zero owned descendants/listeners/gate-window candidates. Evidence-only28a0 and
the final scope clarification preserve sourceb7 and all original failures.
Controlled HTTP, provider fakes and isolated PostgreSQL do not prove live UOA.
Final-head CI38754282407 and Desktop38754282332 are pending. Merge after all
twelve required checks pass, then confirm automatic production promotion.
No additional local run or third-branch push is needed without a concrete failure.
The chronology below retains earlier holds and failed attempts.

The second batch [PR #1337](https://github.com/UnlikeOtherAI/Nessie/pull/1337)
merged at 13:45:35 UTC as `ebfd3482f90b85f453907d5354579090f1dca64b` after
all twelve required checks succeeded on exact reviewed head `4a0120f0c`.
CI38741624204 and Desktop38741624265 both succeeded. Main CI38745448485 and
Desktop38745448707 subsequently succeeded.
Initial Deploy38745448532 completed successfully with image publication and actual
deployment skipped. Follow the automatic promotion after the verification gate.
Automatic Deploy38749816184 subsequently succeeded at exact merged
ebfd3482f90b85f453907d5354579090f1dca64b, with all three actual image publications
and the Hetzner deployment step successful. Parent verified that SHA on main;
second-batch production delivery is confirmed. No manual deployment or cleanup was performed. Original branches and
failed evidence remain, and no whole audit issue is closed by this batch.

Parent reviewed Identity `71fe86eb2`, held its missing MCP authority dependency,
then accepted corrections `0dacfbd16` and `62bcb82de`. The completed backend is
integrated and pushed on `fix/sol-audit-identity-delivery-20261015` at
`8dec514ed7561e7543618c085fc54036953cd598` (tree
`55ec8e3f78814ef4feaa4e11220ced1824a60b5e`). Runtime/test source is identical to
`62bcb82de`; parent clarified one documentation sentence. The eight scoped
MCP source/test dependency files match reviewed `5769e9a0a` exactly. The roster
helper now returns only user references, and two preserved recovery callers
pass selected team/current role and complete secret-writer access. Its existing
actual PostgreSQL recovery case joins the focused assembled-tree gate.
No runtime, compiler, database or browser check has run on this assembly.

Parent reviewed the existing Admin owner's `c24a2c5ac` from exact `8dec514ed`
and fast-forwarded/pushed the combined delivery branch to
`c24a2c5ac87b7b4658f7b6ba72f2a654b5d32eb1`, tree
`5b396ee4ed3c93a10316035d039492e7d3d8ff8a`. The thirteen scoped production,
test and browser fixture blobs equal the reviewed canonical sources. Nullable
rows, stable-ID acceptance and cached-read refusal/Retry are included together;
the bootstrap imports only the two intended modes beside existing Documents.
Focused unit and local-render tasks retain normal prerequisites, and UI tests
stay excluded from ordinary unit CI. No third PR is open.

After prior explicit releases and fresh combined capacity at 13:53:28 UTC,
Identity received the sole Nessie backend allocation on the exact combined tree.
Check released isolated605 database compatibility read-only, then run the focused
API/MCP gate, actual changed-worker build through normal prerequisites and API
production-source typecheck serially with concurrency1/max5120MiB. Preserve606
database, all failed rows and existing tunnels. Admin remains runtime idle until
backend release and a fresh capacity check permit its minimal assembled-tree
unit/local-render/type/headless verification. The blocked UOA reservation remains
unreassigned. No new combined-tree runtime pass is claimed yet.

The c24 attempt subsequently stopped at the knowledge prerequisite build:
the reused local Prisma client lacked the reviewed DisclosureGrant fields.
Read-only605 compatibility passed; zero tests ran, the worker build was not
reached and API typecheck did not start. Parent verified the full failed log and
explicit zero-descendant release. Existing normal Prisma generation is required
before the next reviewed freeze; no database migration or reset is needed.
Evidence506bc3ca3 and a7a1fe9b1's whitespace-only MCP line-length correction are
reviewed, with scoped lint passing and original CI failures preserved.

CI also found a genuine app-disconnect authority regression: a stale actor owner
role overrides the current local member row. The existing refusal test failed
while the other538 MCP cases passed. Identity alone owns a source-only correction
that preserves genuine local membership authority and bound UOA authority,
without copied-role fallback. Keep the existing denial/deleted-row assertion and
include this recovery consumer file in the focused gate. Runtime remains released;
review/integrate the complete correction before fresh capacity and a new freeze.
Admin is idle; no third PR or whole-issue closure follows these partial results.

The correction was subsequently reviewed and integrated with the preserved
failure evidence and whitespace-only lint fix as `68394420c3f2da750d905ca4d73ee27b16f7049c`,
tree `694af79f114f9f3bd96d734cb21dd8d130f38823`, pushed on the delivery branch.
The actual recovery consumer file remains byte-for-byte unchanged; the selected
team tests now explicitly distinguish local current membership from bound UOA
standing, including demotion, deactivation and absent-role refusals. After the
previous release and fresh combined capacity at14:11:14 UTC, Identity received
the sole new allocation for normal Prisma generation, the focused API/MCP gate
with actual worker prerequisite build, then API production-source typecheck.
All run serially/concurrency1/max5120MiB. No database migration/reset is allocated;
both databases and tunnels remain. Admin waits for release and fresh capacity.
The corrected tree subsequently passed MCP75/API14, zero fail/skip/filter,
normal worker prerequisite build and API production-source typecheck36/36
(4 cached,6m18.365s). Parent verified all six raw hashes and exact results,
including both PostgreSQL consumers, and the explicit14:23:18Z ALL-CHILD release
with no remaining observed roots/wrappers; SSH55446/55456 remain intact.
Evidence-onlyf7addea876a4e87152c1259c5f123775222fe409 was reviewed and
fast-forwarded/pushed on the parent delivery branch; source/tests remain683.
The shared local-authority correction must also enter final canonical source
reconciliation so later extraction cannot restore the older resolver.

This scoped reconciliation was completed at14:52 UTC: canonical MCP resolver,
management-comment and selected-team regression now exactly match reviewed683/a484.
Only the matching connector authority paragraph changed; canonical's later
conversational-recovery contract remains intact. No task/runtime/source expansion
or passing check was repeated, and original verification keeps its frozen-tree scope.

After fresh14:25:58Z combined capacity, the existing Admin owner received the
sole Nessie runtime allocation at exactf7/tree8ad809ee54b899b55463345b7169299264004911.
Require clean/pushed STARTACK before normal2unit/7local-render/Admin typecheck,
then invitation6 and announcement4+refusal2 headless cases at1280/390, serially,
concurrency1/max5120MiB/fixed5584–5585. Capture in-run health, actual action/request
proof and all screenshots, then explicit child/listener release. No Admin pass
is claimed yet, and no third PR opens before accepted consumer proof.

The first Admin unit gate at exactf7 stopped1pass/1fail with no skips;
UI/type/browser stages did not start. Parent verified the failed raw hash and
explicit zero-child/listener release. The copied test expected immediate disk
retirement from activate, which only admits projected hydration on this base;
normal flush owns serialization and broader immediate retirement stays held.
Admin alone has a source-only test correction: retain current-null object
identity before and after flush and the strict no-copied-label disk assertion
after it. Align query updatedAt with the fixed fixture clock to exercise fresh
allowlist projection rather than silently rejecting stale fixture rows.
Production/cache policy and the prior-recipient refusal case stay unchanged.
Review/push the checkpoint before any fresh allocation; backend proof remains valid.

Parent reviewed the exact two-file correction01169e83c585acb67dbc4e7da8288177c7a420ad,
tree02561251af75d735b0524b35d515f6294a5eb769, and fast-forwarded/pushed the
third branch. Production and the prior-recipient API case are unchanged.
After fresh14:32:12Z combined capacity and the verified prior release, the same
Admin owner received the corrected2unit and still-unrun localUI/type/browser
allocation at exact01169, with the same serial limits and release requirements.
No result from this new allocation is claimed yet; backend proof is retained.

That corrected freeze passed2unit/7localUI/Admin typecheck11/11. The first
invitation browser case then timed out before any control rendered; its blank
failure screenshot and health200/@viteclient were inspected, with zero completed
browser cases. Parent verified the three successful logs, failed browser log,
zero-owned/listener release and all-gone wrapper followup. No production cause
was established from the original incomplete startup evidence.
Reviewed diagnostic-onlye47f09d9ef03bca65301ab8a04ecf1d50be8115c preserves
selectors/timeouts/assertions and now retains page/console/request/root/Vite
failure details. Parent fast-forwarded/pushed it; after fresh14:36:51Z combined
capacity, the same Admin owner received a browser-only allocation at exacte47.
Run invitation6, stop first failure, and proceed to unrun announcement4+refusal2
only if green. Do not repeat passing unit/UI/type/backend gates.

The diagnostic attempt retained the concrete bootstrap exception:
applyMeResponse is not a function. The invitation fixture inherited a sparse
Documents session but mounts the real FocusModeProvider/useSessionMe consumer.
After explicit zero-owned/listener/gate-window release, reviewedb7d97a92fe03560d99c7a15cc40b467ed86fc223
adds fixture-local me state and its stable setter as the required callback.
The real provider/query remains mounted; shared Documents, production, selectors,
timeouts and strict assertions remain unchanged. Parent integrated/pushed it,
verified the diagnostic/raw/release hashes, and allocated only the browser
journeys again after fresh14:40:10Z capacity. Existing passing gates are retained.

The backend assembly used the existing Identity owner as sole writer in
its original owned worktree on `fix/sol-audit-identity-readers-delivery-20261015`
from exact second-delivery `4a0120f0c5ccda2ea14af5c93e08dace60846a9f`.
Original branches and databases stay preserved. Assemble reviewed invitation
metadata/recipient projection, current-roster nullable announcement display,
and N11 credential principal containment with
the complete product-scope guard source and its selected-team regression. N11's
test alone does not deliver its guard: the second-delivery base lacks
`credentialPrincipalAccess`. Avoid whole Identity snapshots. If one slice needs
an unaccepted U3 endpoint or authority prerequisite, leave that slice held with
its exact dependency; do not substitute local/copy/operator authority.

Call-start relation minimization was considered but is held from this batch.
On base `4a0120f0c`, `api/src/services/calls.ts` still maps
`startedBy.displayName` and participant/invite `user.displayName`, and
`api/src/routes/calls.ts` maps `startCallForUser` directly after creation.
Removing those relations requires the neutral mapper and post-commit display
projector from the held U3 closure. Parent confirmed these exact consumers;
the earlier original-tree call-start proof remains valid for that tree only.

Keep the invitation and announcement API/schema contracts and their actual Admin
consumers in the same eventual PR. Admin implementation begins only after the
parent reviews and integrates the backend prerequisite. No new UI or unrelated
people modes. The reviewed combined backend allocation is recorded above;
consumer runtime checks follow its explicit release and fresh capacity.
Existing original-tree proofs are retained without being claimed as proof of
the newly assembled batch. PR1337 production promotion is confirmed above;
the third PR requires complete server and consumer verification.
### Third-batch current CI correction

Parent accepted source `50ea2ef6a` and documentation-only
`f72373b7434ee0ba1093cee9ddef2f4a75049a1a`, tree
`b6e844b64101f384f4c6cf161e64c4984d41f4e2`, and fast-forwarded/pushed the
third delivery branch and PR1341. Source-scoped lint passed; the expanded
legacy-test lint failure remains recorded without a waiver. Generated Prisma
fields/schema still match the accepted683 artifact, so no generation is repeated.
After prior releases and fresh15:29:24Z combined capacity, Identity verified
the exact clean/pushed freeze. Read-only605 migration/checksum/exclusive-session
preflight passed. The normal correction gate passed63/63 (runtime5, worker32,
API26), zero failures/skips/filters, Turbo38/38 with9cached in3m47.778s.
Actual changed-worker prerequisite build ran before the consumers; normal API
production-source typecheck passed36/36 with9cached in3m20.201s. Parent verified
all five raw hashes and the15:40:55.8926900Z ALL-CHILD release, remaining[].
Evidence-only `a8a7278850eacde6d8317bfdbbb659f3c3aae06a` was reviewed and
fast-forwarded/pushed to PR1341. Current delivery CI38763062901 and
Desktop38763062921 now target a8. The prior13 failures remain preserved.

An earlier owner-branch Windows Native job116510453941 on the same f723 source
failed one custody test (58passed/1failed): the post-exit kernel job membership
had not cleared at its immediate assertion. Parent retained complete log
`ci-38760547835-116510453941-complete.log`, SHA256
`FD783F5BFC5C72A24DA193F63981CAE424E9AE200E1DD23F82403241EB6AB34D`.
Existing Identity owns SOURCE/LIGHT diagnosis of this exact test and its
kernel synchronization contract; no runtime allocation or weakened custody
guard is authorized. The delivery f723 Windows run was automatically cancelled
by the evidence push, not a passing result. No manual retry/cancel was used.

The resulting test-only3b415cabb495bae272f3e0715de6cb710a498b66 was reviewed
and integrated into PR1341, fourth0b4910414647d1d5e3e0547460d156e67cc34c57
and canonical2cc1d0069. It releases the exited fixture-child handle, observes
exact kernel membership before the original clearance assertion and cleans up
only its own child handles on panic. Production rules/Cargo/CI are unchanged.
After Boundary's release and fresh15:58:36Z combined capacity, Identity received
the one-case native allocation on3b, with one build job and test thread.
Read-only prerequisite discovery found Rust but no discoverable MSVC linker or
Windows SDK. The attempt stopped before Cargo; zero tests executed and no native
compiler/test exit or ignored/filtered totals exist. Explicit ALL-CHILD release
at16:03:14.3626495Z confirmed no owned roots/recursive children/wrappers, with
both SSH tunnels retained. No toolchain change, alternate host or local pass.
Parent reviewed evidence-only42bfcabe5 and pushed it into canonical4067a4ee3
and fourth6fcbba291; complete manifests/hashes are in the native test guide.
PR1341 remains at3b while CI38765145247/Desktop38765145770 finish; the blocker
is disclosed in its body without a documentation-only head push. Acceptance
still requires the actual current-head Windows test result and all12 required
checks. The original failure and local prerequisite block remain preserved;
no full local59-case suite, MSI, server, protocol or UI repeat is allocated.

Canonical reconciliation of the accepted reader/Designer correction is now
complete as a scoped source integration. Its directory error class, existing
DeepWater live admission, strict origin/selected-team fixtures, sibling-team
refusal and later conversational-recovery contract are preserved. The donor's
same-team nonmember refusal remains alongside the sibling case. All137 existing
Turbo tasks and package scripts are unchanged; the exact focused correction
task is added. The f723 evidence retains its frozen scope; broader canonical
combined verification and worker build remain pending without a parent runtime
allocation or dependency installation.

Exacta484 CI38754282407 completed with thirteen failing cases across five test
jobs. Runtime's reader-policy assertion detected the direct invitation
`/org/me` reader; worker unit had five DeepCRM/managed-connector failures,
worker database had one Designer group-grant failure, and API had five
public-origin OAuth failures plus one managed-lifecycle failure. Full raw logs,
original assertions, per-leg totals/skips and hashes remain in the canonical
progress entries. A base-only owner-branch push automatically started
CI38758298091/Desktop38758297923 on unchanged a484; those runs include no fix.
Existing Identity owns this source/light correction
from a484, preserving the accepted683 authority rules, current selected-team
boundaries and all original success/refusal assertions. Diagnose shared reader
compatibility rather than merely exempting the new caller. Fixture corrections
must model the actual contract; any product defect needs its owning source fix.
Parent review and a new pushed freeze precede fresh capacity and minimal checks.
No runtime allocation or passing-suite repeat is authorized by this assignment.
The Designer correction must pass selected-team full access with live bound
authority or current genuine-local membership, preserving the existing
unjoined-private-channel refusal. Management reach cannot become grant reach.
Keep the existing protected-access PostgreSQL consumer and four live-authority
helper contracts in the minimal gate; preserve failed fixture rows. All external
authority reads precede grant transactions. The API fixture corrections retain
their origin/proxy/configuration and lifecycle refusal/no-mutation assertions.
Fourth-batch assembly may continue on a484, but its integration must include the
accepted third-batch correction before final verification and PR delivery.

## Fourth batch: callback and upstream protocol boundaries

Current delivery: [PR1343](https://github.com/UnlikeOtherAI/Nessie/pull/1343)
merged at16:57:04Z as27c96acc558bd5b3f5a6736a00fdc3490aaedfe6 after all twelve
required checks passed on pushed7df77e8567b657d4f01e440c10ae0f5502a4cf4b,
tree764f2e7d2095e7cefda39f423b9dad608c5e826d, with28 scoped paths.
The actual accepted third3b head is a merge parent. Its only add/add conflict
was the native evidence guide; the complete reviewed guide retained both the
local prerequisite block and accepted CI proof. Relative to previous6fcb,
only that guide changed, preserving all tested protocol source/tasks/fixtures.
The accepted36-case gate and API/Admin types retain their frozen scope without
repetition. CI38769761183/Desktop38769760931 and aggregate Test116553652889
succeeded. Parent verified third746 and fourth27c96 are ancestors of fetched
main27c96. MainCI38773248631/Desktop38773248529 started; initial automatic
Deploy38773248500 succeeded with publication/deployment skipped, so actual
production remains pending. No fourth local gate is repeated. The separate fifth
verification below belongs to Workflow. The submitted body is preserved as
`.codex-pr-boundary-body.md`.

At17:05 UTC the existing Boundary owner received a separate SOURCE/LIGHT
diagnosis of Deploy38773891919/job116556430020, from exact main27c96 in its same
owned tree/new `fix/sol-audit-deploy-recovery-20261015` branch. The gate timed out
roughly ten seconds after starting; this alone does not establish a source bug.
Preserve the complete raw failure and inspect the existing timeout/retry contract
before proposing a bounded correction. Trusted main/ancestor/identical-tree,
image artifacts and exact-SHA/no-rollback checks remain mandatory. No manual
dispatch, retry, publication, production SSH or second runtime is authorized.
That allocation later stopped and released; the fifth-batch failure below is
now assigned to Workflow for a source-only build correction.

Parent reviewed the five-path source checkpoint0d3e93a240 and verified the full
failed gate log, SHA640F3F40F9282BE3F626D9326A21F1D53C97442E7ACD5657CBEFF383029B9CE7.
The helper retains10-second deadlines, at most three metadata reads and250/500ms
pauses; all eligibility/publication decisions remain unchanged. Acceptance is
pending a narrow source follow-up: an aborted response body may report AbortError,
so recovery must recognize that error only when its own signal has a TimeoutError
reason, while unrelated cancellation remains immediate failure. The regression
must exercise that signal ownership. Corrected16a5d7bf3 subsequently satisfied
this review and was integrated with all four source/test blobs verified exact.
After Workflow's release and fresh capacity, the37-case root gate passed on16a5:
seven transport and30 unchanged policy cases, zero fail/skip/cancel,807.1941ms.
The raw log/release hashes and17:24:44Z explicit release are recorded in
the deployment guide. Evidence10825bfec was reconciled only into canonical;
the delivery head stayed16a5. PR1344 merged17:26:24Z as1ae582723 after all twelve
required checks passed (CI38776588463/Desktop38776588392). InitialDeploy38777346857
skipped publication/deploy. Subsequent automaticDeploy38777919043 completed all
three actual image publications and Hetzner rollout at17:36:49Z on exact merged
1ae5827235a1e7ceab8fffccd2c3f35c2a80f67d; parent fetched and verified that SHA on
main. PR1344 is production-delivered, with the initial skipped wake retained.

Third/fourth production is confirmed separately: automaticDeploy38775886205
published all three images and completed its actual Hetzner deployment step at
17:26:12Z on27c96acc558bd5b3f5a6736a00fdc3490aaedfe6. Parent verified third746
is its ancestor and this deployed revision remains in main. The earlier skipped
promotions and failed gate remain history. No further third/fourth checks repeat.

Parent accepted pushed source checkpoint
`dd3b00da4ff6a56508d44cb0fa738f403d6710bf`, tree
`70f8a342cdf47bd6ad6f7a79e1cb8c68c83348cc`, after reviewing all27paths.
The complete voice sender/outbox contract, bounded ZIP stream, callback admission
and exact-byte queueing, focused tasks and retained-failure fixtures are included.
Auth hook, raw parser, provider verifier and schema prerequisites already present
on a484 remain unchanged. No runtime pass is claimed. Parent integrated this
source atop accepted third correction f723 as
`321327598cea8cef1d366b69805639885697fd9c`, tree
`fea8879fd68e6978d2fbbb204bb6920619d14953`, on pushed
`fix/sol-audit-boundary-delivery-20261015`. Three adjacent task additions were
resolved by retaining both definitions. All123 Turbo definitions and36 reviewed
donor source/test/document blobs are preserved exactly. Parent then integrated
Identity's evidence-only a8 as `38731db3c76ddd064d9ce012613a345cd30ab8cf`,
tree `2cedeab79a5c8ba8dc73104816cffe4ed3c97b24`, and verified source unchanged.
After Identity's explicit release and fresh15:45:26Z capacity (Maxis26.4GiBfree,
CPU4%; Fedora6472MiBavailable/5876MiBswapfree, load3.63/2.86/2.15, no current
swap/blocked/I/O wait), Boundary has the sole Nessie runtime allocation.
It acknowledged exact clean38731/tree2cede/diff0 in the same owned tree on new
`fix/sol-audit-boundary-protocol-verification-20261015`, preserving dd3 and
all original branches; the unchanged base was not pushed again. Read-only605
compatibility/exclusivity and generated-client checks precede normal serial
test:boundary-protocol API/Admin/worker, then API production-source and Admin
typechecks only if green. Normal prerequisites, concurrency1/max5120 remain.
The exact38731 protocol gate passed36/36 (API25/Admin7/worker4), zero failures
or skips, Turbo40/40 with36cached in56.867s. The actual normal worker build ran.
Serial API production-source typecheck passed36/36 with34cached in1m21.081s;
Admin passed11/11 with10cached in40.213s. Parent verified raw hashes and the
15:54:31Z ALL-CHILD release, zero roots/wrappers/recursive descendants and retained
tunnels. A corrected empty-array loop affected only the release diagnostic;
its identified shell14556 was terminated after tests exited, with no runner,
fixture or tunnel stopped. Evidence-only52ff9c69990246666c53fb431f27c380e2b2638f
was reviewed and fast-forwarded/pushed to the fourth delivery branch, with
source identical38731. The native3b correction and its42b prerequisite-block
evidence are now integrated on fourth6fcbba291, with source unchanged0b491.
All Nessie runtime is released. No fourth PR is open; actual current-head
Windows proof and the third delivery dependency remain pending. The passing
protocol checks are retained without repetition.

The existing Boundaries owner will assemble N20–N25 in its original owned tree
on `fix/sol-audit-boundary-protocol-delivery-20261015`, starting from exact third
delivery head `a4841bde081e2a04b030d0e38da864191bc2a5ea`. This is source/light work
only until parent review, a pushed combined freeze and a fresh resource allocation.
Preserve all original branches and databases. The batch joins callback URL
redaction, public provider callback admission with raw signed bytes, bounded ZIP
preview inflation, and strict Ledger response/usage acknowledgement handling.
Include the existing Admin voice outbox and every affected typed sender in the
Ledger contract; no visible UI or unrelated voice/identity refactor is requested.

Reconcile the already-authored canonical fixes and focused regressions against
this base instead of copying the full boundary snapshot. Preserve current
provider authentication/rate limits, logs needed for diagnostics, download/list
behavior, durable queued reports and exact acknowledgement ownership. Parent
inspection found that the remaining global-auth-hook diff is unrelated UOA
credential error mapping, so do not import that file wholesale. Include only
callback prerequisites actually absent from the delivery base. N26/N37 recovery
authority and other U3-dependent changes remain outside this batch.

Provide the complete producer/consumer source, scoped tests/tasks, rollout
limitations and self-review as a pushed checkpoint. Select minimal normal Turbo
checks after assembly; do not run the original broad boundary gate or claim its
old frozen results cover this tree. Code delivery does not rotate earlier exposed
callback tokens or prove a live provider integration. Assembly used no runtime;
the subsequent bounded allocation is recorded above. PR1341 CI/green merge retains
priority; this fourth batch cannot open until its dependencies and local checks
are accepted. No whole issue closure follows source extraction.

## Fifth batch: route responsibility boundaries

The complete delivered source, failed attempts, accepted proof, CI and production
record is preserved intact in [delivery history](2026-10-15-audit-delivery-history.md#fifth-batch-route-responsibility-boundaries).

## Later identity and UOA delivery

Keep nullable contracts, canonical reader projections and their actual Admin
consumers together. Identity confirmed that U3 self/account/avatar and original-viewer historical
display consumers require their matching accepted upstream endpoints. No
main/deployment mapping for the checked UOA implementation was established; do
not treat those consumers as independent of the upstream release. Existing
invitation recipient/announcement roster reads, product-scope N11 checks and
unused call-start profile removal introduce no new U3 endpoint requirement; the call-start change nevertheless depends on the held consumer refactor described above and cannot be extracted onto this delivery base alone. The already-authored N11 selected-team principal-target matrix subsequently passed its one actual registered-route LOCAL PostgreSQL case at owner1a154999d/exactcanonical46e9 tree: 36/36 Turbo tasks,31cached54.86s,zero skips. Parent accepted evidence32a22efd6 asfd4e2bc00, verified rawhash/totals and explicit release; no production change, IdP claim or whole-issue closure. Preserve current-main
SMS behavior when merging the nullable avatar change in CommsMessageGroup.
Agent Store moderation display is product-approved but its upstream purpose
contract is unimplemented. Background/writer/avatar/invalidation/migration
acceptance remains open. These dependencies must not delay an independent first
recovery PR or be concealed by premature cutover.

UOA execution remains subject to the recorded automatic-review restriction;
batching does not authorize resuming, rephrasing or indirectly running the
rejected validation. Existing UOA source/evidence and failed schemas stay intact.
No UOA delivery branch or additional compiler allocation is created by this plan.

Aim for a few substantial PRs rather than per-issue PRs. Record exact included
issues, commits and verification for each assembled batch, attach each PR, fix
required CI and merge green. Cleanup follows final delivery only.
