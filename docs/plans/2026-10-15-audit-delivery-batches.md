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
| Six earlier PRs 1335/1337/1341/1343/1344/1345 | Merged and production-confirmed | None; retain evidence without polling or rerunning |
| Skills verification PR1347 | Merged7ae3684ae; main CI passed and automatic Deploy38801672432 published all three images and deployed exact7ae to Hetzner at20:32:51Z; fetched main ancestry verified | None; retain initial skipped wakes and accepted evidence without polling or rerunning |
| N-29 live entitlement cache reset, [PR1352](https://github.com/UnlikeOtherAI/Nessie/pull/1352) | Merged22:07:17Z as7b02c1b13d38f3ee0bc9e08800b83d58d3ddc4e8 after all12 required checks on exact080231233/tree d1feb94d4. MainCI38814901650 and automaticDeploy38816071922 succeeded; actual admin/app/web publication jobs116701040591/116701040620/116701040885 passed, and Hetzner116702423504 Deploy prebuilt images succeeded22:24:58Z on exact7b02. Parent fetched exact main and verified deployed ancestry | None; retain initial skipped Deploy38814901637 and accepted local/CI evidence without polling or rerunning |
| N-38 dashboard request typing, [PR1354](https://github.com/UnlikeOtherAI/Nessie/pull/1354) | Open/attached at frozen1736bad7a/tree d5960d3a9 from main7b02. Local normal API typecheck accepted36/36 after restoring the normal generated prerequisite; initial failure retained. All-child release confirmed; deliveryCI38818032376 still awaits three API shards/aggregate Test, Desktop38818032387 passed | All12 current-head checks plus actual parent delivery aggregate Test, then merge and automatic actual promotion |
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

All nine submitted batches are merged and production-confirmed.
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

| Next-stage work | Prerequisite and expected result |
| --- | --- |
| Remaining canonical acceptance | Identify the actual remaining source delta after delivery, retain later contracts, and run the missing changed-component checks; include a normal worker build when worker inputs change. Broader combined runtime remains unrun. |
| Identity/profile and membership retirement | Accepted matching upstream endpoints and migration/writer/invalidation contracts must precede dependent consumer cutover. Preserve stable product references and genuine local installations. |
| Agent Store moderation display | The product decision is approved; implement and accept the technical purpose, reviewer-entitlement and organisation-policy contract before its consumer. Organisation ownership/operator status is not substitute authority. |
| Historical N-14/N-16 recovery | Obtain trustworthy evidence of the original actor or a specifically authorized recovery flow; do not manufacture an actor or hand-edit stuck records. |
| Remaining finding disposition | Review N-56/U-36 counterevidence and reconcile U-05's actual attempt-counter implementation/proof. Preserve the mismatched historical note and keep the finding open meanwhile. |

### Next component: N-38 dashboard request typing

Parent reconciled the recorded N-38 checkpoint at canonical
`2fffab472b353bab6e4f7a9d56d12874428c3edf` against reviewed main
`7b02c1b13d38f3ee0bc9e08800b83d58d3ddc4e8`, limited to the dashboard
context, its three route callers and their direct request/reply dependencies.
Main's ServerContext, sendApiError and If-Match helpers already accept Fastify's
real request/reply types. The remaining impossible casts can be removed without
changing authorization, endpoints, schemas, grants or held upstream contracts.

| Delivery boundary | Source or acceptance requirement |
| --- | --- |
| Shared context and complete callers | Type contextFor with FastifyRequest/FastifyReply in dashboard-route-context.ts; remove matching never casts there and in dashboards.ts, dashboard-sources-routes.ts and dashboard-sharing-routes.ts |
| Preserve main behavior | Retain the DashboardRouteContext alias, caller type imports, source-notes handler location, registrar order, comments and authorization/error responses; do not copy unrelated donor relocation or comment removal |
| Excluded dependencies | Main dashboard wire schemas and existing API/If-Match helpers remain unchanged; no Knowledge, U3, identity, service, worker or product-surface change |
| Missing verification | Parent review of the exact extracted diff and a clean pushed freeze, then normal API production-source typecheck through Turbo's existing prerequisites; do not repeat unchanged N-39/API11/browser suites or add implementation-mirroring tests |

The existing Boundary owner assembled the source in its original worktree on
`fix/sol-audit-dashboard-typing-delivery-20261015`. Parent accepted pushed
`1736bad7a147b1d59138c4454454077a939f677e`, tree
`d5960d3a95136433d1279130c6d2a8ae82210052`, directly atop reviewed main7b02.
All five paths were reviewed: four production files and the
[focused guide](../testing/dashboard-request-typing-delivery.md).
Independent exact text transformation confirmed only 30 erased assertions,
the type-only import and the request/reply annotations changed. The seven
direct dependency/registrar/test paths checked stayed byte-identical to main.
The parent delivery branch `fix/sol-audit-dashboard-typing-integration-20261015`
is pushed at the same freeze. Canonical already retains the typed source;
the guide is integrated without replacing its later route contracts.
Owner source ESLint/Markdown and parent diff checks passed. At source review,
runtime acceptance was unrun. Any compiler allocation requires the prior explicit
releases, fresh combined Maxis/Fedora capacity and sole-Nessie-owner rules.
No unchanged N-39 tests, browser suites, database or provider work is needed.
This establishes the extraction's source scope, not N-38 acceptance or closure.

After canonical integration2b60af3ba and the pushed delivery freeze, parent
allocated only the normal API typecheck to the existing Boundary owner on
Windows Maxis. Fresh combined capacity at22:35:20-21Z showed26.07GiB free and
3% CPU on Maxis; Fedora had9372MiB available,5787MiB swap free, zero memory/IO
pressure and83% sampled idle despite elevated CPU contention. No VM work was
allocated. Prior explicit releases remain accepted; the UOA reservation stays
unreassigned. The owner START ACKed exact clean/pushed1736 at22:36:29Z with
zero previous owned Node/Turbo/pnpm/shell roots, a PID/parent/creation baseline
and both original SSH identities/listeners preserved. The normal chain uses
max5120/concurrency1 and UTC; raw results and explicit recursive release remain
pending. No install, separate
build, generation, test, server, database, browser or provider work is allocated.
DeliveryCI38818032376 is running on1736 and Desktop38818032387 passed; these
statuses do not establish the pending local compiler result or a merged PR.

The allocation ended with exit2 at22:40:06Z after30/32 successful tasks,
seven cached,3m22.221s. Team-admin compiler cache miss0930fb5c9423faa2
reported missing generated CommsMessage.ccAddresses at its unchanged mailbox
consumer; the API compiler was never reached. The checked-in schema contains
the field but the worktree's generated schema does not. Parent verified the
raw log/result/release sizes and hashes and reviewed owner evidence-only
cedc7e0b190c7510b25a7d7548963cd25c3399f0; all four product blobs are unchanged.
All16 observed process identities were gone at22:40:53Z, with recursive
follow-up at22:41:07Z and the original SSH tunnels intact. The first failure
and generated prerequisite evidence must remain preserved.

The next required step is the documented serialized `pnpm prisma:generate`
prerequisite, then the same normal filtered API typecheck on frozen1736.
This corrects generated files from the already-reviewed schema; it changes no
schema, migration, source, database or test boundary. Before authorizing it,
parent must record this review, retain the clean pushed source freeze, verify
fresh combined capacity and allocate only the existing Boundary owner.
Preserve the old generated client before regeneration and do not bypass Turbo
prerequisites, clear caches or repeat passing suites. A new raw compiler result
and explicit all-child release remain required; CI's passing Type Check alone
does not satisfy the pending local acceptance.

After pushing the reviewed failure record as1c95781d4, parent authorized that
prerequisite correction and failed-check retry in the same Boundary worktree.
Fresh22:43:46-47Z capacity showed Maxis26.12GiB free/CPU3%; Fedora9464MiB
available/5787MiB swap free, zero memory/IO PSI and83% sampled idle despite
CPU contention. No VM work is allocated. The owner must preserve the old client
outside the checkout, keep cedc's evidence branch, check out exact pushed1736
without reset, and capture a new baseline/START ACK before normal generation.
The generation and typecheck have separate new logs; the first failure remains
intact. The same one-owner, bounded-heap and explicit-release requirements apply.
No database operation, migration, source correction, installation, separate
build or passing-suite repeat is authorized. The UOA reservation is unchanged.

The owner START ACKed exact clean detached1736 at22:44:32Z after preserving the
old generated client:18 files/90,092,867bytes. Parent independently matched every
backup file and its2,750-byte manifest SHA
`9fcef984e1f8cb01395c716d3bed87f5583883aa1c29f0935e040db6e38b8eff`.
Normal generation ran once and passed at22:45:11Z. An intervening literal-spacing
guard stopped on Prisma's formatting; its false result remains preserved and
the normalized field declarations match. No second generation or source change
occurred. The same normal API typecheck passed36/36 tasks,30cached,2m26.607s,
with actual API compiler cache missddc9eaa429127280 and the normal5GiB bound.

Parent accepted all13 final artifact sizes/hashes and manifest SHA
`5d0dfa1da8db4a00996990d767a389b2f9d9fd730b00ee84fbbe9cf3149f58f7`.
Explicit all-child release22:48:35Z and follow-up22:48:46Z confirm all17 observed
identities gone, owned/recursive/new-engine/listener sets empty and original
tunnels intact. Reviewed owner checkpointdbf0fc6b637b948f53967ed57b042eb75702683a
changes only the focused guide, with all four production blobs unchanged.
Parent integrated that evidence canonically and opened/attached PR1354 from the
unchanged delivery freeze; the actual tenth submitted body is preserved in
`.codex-pr-dashboard-typing-body.md`. Local compiler acceptance is complete.
At submission, the parent CI still had three API shards running and no aggregate
Test; the displayed required Test failure came from owner run38817915766/job
116710476311 on the same SHA. It is not the parent delivery aggregate result.
All12 required checks and actual parent Test remain the merge gate. No extra
runtime is allocated and no whole finding or overall remediation is closed.

### Delivered next-stage component: N-29 live entitlement cache reset

Parent compared only the recorded N-29 component and its direct dependencies
at canonical `c8143275750a2919003a4db9362b6a501fb43cff` against reviewed main
`ec1ddd69b9f58d3fa2496fd1841cf6bc2e17b73a`. Live `/me` responses bypassed
the existing entitlement reset at that baseline. The completed canonical seam
was assembled against the existing `MeResponse` contract, which already supplied
the optional `organizationWide` membership flag. PR1352 now contains that seam.

| Extraction | Exact source and dependency boundary |
| --- | --- |
| Apply live permissions after clearing old content | `AuthSessionProvider`, `auth-session-query-reset`, the async `auth-session-context` signature and all three `facades/auth/hooks` consumers; reuse main's existing session boundary and team-content retirement |
| Keep cache generations separate | Only the scope-change cancellation/clear in `read-query-cache.activate`, the `organizationWide` addition to `readCacheScope`, and `TeamQueryProvider`'s StrictMode cleanup correction |
| Focused acceptance | Extract the existing N-29 helper/cache tests and real AuthSessionProvider/useSessionMe/TeamQueryProvider browser lane; retain stale-response, revoked-project, generation and delayed disk-write assertions, plus unchanged-permission usability and restored-read behavior |
| Held adjacent work | Do not extract identity disk projections, legacy snapshot sanitization, `team-query-state` sanitization, U3 readers or avatar implementation. The existing avatar callback only follows the async function signature; it receives no new acceptance claim |

Existing Admin owner received source-only assembly in its original worktree,
on `fix/sol-audit-live-entitlements-delivery-20261015` from the reviewed main
above. It must report a clean pushed head/tree, complete path manifest, focused
commands and its self-review. Parent then reviews and integrates the assembled
source before any runtime allocation. The prior broad Admin passes belong to
their original trees and do not establish this extraction's acceptance.
Focused unit checks, normal Admin typecheck and the local headless journey at
1280/390 remain **unrun** on the new assembly. No live UOA, PostgreSQL or provider
work is required for these controlled browser checks; no upstream hold is
released by them. N-29 stays open until its own complete acceptance is recorded.

The first source assembly is pushed at `258c6ca5d6968e6879560d615ced29bcf763e107`,
tree `fbb89a0397cc3f112c7fe6dad707b53fb83f4411`. Parent reviewed its 18 paths
and confirmed the excluded identity work stayed outside the extraction.
Review found one race in the existing helper: a queued old-session echo could
start its boundary reset after credentials changed, before the final stale
publication guard rejected it. The same owner is correcting freshness checks
before queued boundary execution and adding the focused regression. This is
still source-only; runtime acceptance waits for the corrected reviewed freeze.

Parent accepted corrected `08023123344a5975149f35f73fa0a829cec30df8`,
tree `d1feb94d48f6762c3059c06e49505c2290ba0f83`, after reviewing its exact
three-file helper/test/guide delta. The queued boundary now checks captured
token, current response and revision before any reset, and keeps the final
publication guard. Its regression preserves newly admitted content when two
old-session echoes overlap a credential/team switch. Canonical integrates the
correction and focused evaluation files without replacing its later identity
contracts. This is the source freeze for nine unit cases, one local renderer
case, normal Admin typecheck and the 1280/390 headless journey; all remain
unrun until the separate sole-owner allocation and fresh combined capacity check.
The [focused guide](../testing/live-entitlements-delivery.md) retains both
source checkpoints and the exact commands.

The separate allocation passed on exact080 with normal prerequisites/cache,
concurrency1 and max5120 on Windows Maxis. Fresh combined capacity at21:54Z
showed26.30GiB free and2% host CPU; Fedora had9460MiB available but elevated
CPU contention, so no VM work was allocated or altered. The owner ACKed the
clean freeze, fixed5584/5585 and zero prior owned runtime at21:55:47Z.
Unit9/9, renderer1/1, normal Admin typecheck11/11 tasks (actual compiler cache
miss) and headless1280/390 all passed without retry or source change.
Parent matched all16 raw artifact lengths/hashes against manifest
`612416c2a4a2a7505c7625c8a0b863725f1d649951c5a8925456744462f86e34`,
checked health/results/logs, sampled four of the six owner-inspected PNGs and
confirmed final21:59:38Z release. The initial transient console-wrapper audit
remains preserved. Evidence-only3d1dcba1c changes only the focused guide and
is integrated canonically; the tested PR1352 head stays080.
Actual submitted `.codex-pr-live-entitlements-body.md` is preserved as the
ninth body. All runtime is released. No passing gate repeats or whole-finding
closure follow from this scoped proof.

All12 required checks then passed on the unchanged080 delivery head. Parent
verified the actual delivery Test aggregate116695443522, separately from the
earlier owner run sharing its SHA, and merged PR1352 at22:07:17Z as
`7b02c1b13d38f3ee0bc9e08800b83d58d3ddc4e8`. Fetched origin/main matched
that commit and ancestry passed. MainCI38814901650 then succeeded. Initial automatic
Deploy38814901637 completed overall SUCCESS but skipped actual publication
116697103779 and Hetzner116697104459; that initial wake remains preserved.
Subsequent automatic Deploy38816071922 completed SUCCESS on exact7b02. Actual
admin/app/web publication steps and jobs116701040591/116701040620/116701040885
succeeded, followed by Hetzner116702423504 Deploy prebuilt images at22:24:58Z.
Parent fetched exact origin/main7b02 at22:25Z and verified deployed ancestry.
This completes the submitted queue; no further polling, local gate repeat or
delivery-head push is needed. Next is source-only reconciliation of one existing
remaining component/checkpoint into the scoped delivery list above, retaining
its exact source, missing changed-component acceptance and upstream prerequisites.
No new runtime allocation or whole-issue closure follows from this promotion.

The UOA execution restriction remains in force throughout. This plan does not
resume, rephrase or indirectly run the rejected work. Existing owners retain
their ownership; any future runtime allocation needs the same explicit release,
fresh combined capacity and exact-source freeze. Update this document after
each accepted merge/promotion, and close a whole finding only against its own
acceptance evidence. Cleanup remains deferred until final delivery.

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

Base: `3dfeb83bcd9004f288f56a52ee5dca3c453eef5c` on Nessie main. Existing owners
confirmed that this server-only scope has no new Admin or unmerged UOA identity
prerequisite. Workflow and Boundaries are assembling source in their existing
owned trees on new delivery branches, preserving their original branches.
Parent assembled and pushed `826ba8af8507afc605962dce9140680ef5aaf675`, tree
`4b72f86fd56a24f5020128dcd1830e0a6ed520d8`, on the parent delivery branch:
Workflow `fd7ad9614` plus reviewed N42 `6af333c4c`, integrated as `826ba8af8`.
Only adjacent task additions conflicted; both tasks and their normal dependency
chains were retained. Source review confirmed all Workflow runtime blobs match
the already reviewed canonical implementation except the narrow entry-point
shutdown/export changes; tests and four migrations retain their reviewed blobs.
Main's publication/UOA/Admin behavior and the N42 pre-sweep implementation remain.
[PR #1335](https://github.com/UnlikeOtherAI/Nessie/pull/1335) merged at 12:44:08Z on 2026-10-15 as `843abfea0924d3cf21a8a89b2c0458ad6f6b61a2`, after all twelve required checks on `cc7f508d0741ea68dc3eb3fc5f68d4c1ad2ee61a` passed (CI38733668837 and Desktop38733668889). Main CI is pending; the initial Deploy wake-up skipped promotion, so production delivery is not yet claimed. The original ca866 CI failed three test fixtures; all eleven non-Test required names passed. Corrections b3803d8f6/123711d71/b62b652bb/61127d40a preserve production guards and original assertions while using selected-team and captured-starter fixtures. The minimal worker retry exposed an unsupported fixture context field; its rows/log remain retained. Correction f27ed36a7 constructs schema-valid authority, and all five affected cases then passed separately (worker1/API4), zero failures/skips/cancellations. Parent verified raw hashes and accepted evidence-only c577; its production/test source is identical to f27. Required CI at that earlier checkpoint was pending. Earlier same-source f27 CI38730586176 worker db2 failed447/448 because newsletter-send.test.ts required an exact10/20 claim split and observed14/16. The reviewed fdd3332f1 fixture correction preserves production and all23case names, with22unrelated case ASTs unchanged. One allocated PostgreSQL case then passed with0fail/skip/cancel, checking actual30recipientIDs, exclusive bounded ownership and matching sends once. Parent verified rawhash/totals and explicit child/55452release; evidencecc7f508d0 is pushed with sourceidenticalfdd. Required final-head CI subsequently passed and the PR merged; no broader local gate repeated. No full95-case repeat or issue closure is implied.

The frozen source passed Workflow 93/93 (API66, worker19, team-admin8), N42
2/2 including the real database case beyond 200 requests, and normal API
production-source typecheck36/36. Tests had zero failures/skips/cancellations.
Parent verified the actual totals and all five raw log hashes in the delivery
branch's scoped evidence document. The new isolated database applied all604
migrations; retained606 database and failed fixtures were preserved. Gates ran
sequentially on Maxis with Fedora PostgreSQL, concurrency one/max5GiB, after
explicit release and fresh combined load. Workflow explicitly released all
children and closed its owned55452 tunnel/listener. That allocation is released; the current document allocation is recorded below. The blocked UOA reservation remains unreassigned.

- Workflow branch: `fix/sol-audit-workflow-delivery-20261015`.
- Boundaries branch: `fix/sol-audit-continuation-delivery-20261015`.
- Planned parent branch: `fix/sol-audit-recovery-delivery-20261015`, assembled in
  the existing parent integration worktree; preserve the canonical integration
  branch and return to it for tracker updates.

Workflow owns admission, durable approval effects, maintenance retry and overlap
recovery. Its source donors are the Workflow portions of `9e7ecc595`,
`b76c92566`, `aa1dbd3c8`, `8b3c98cd4`, the approval-effect delivery/test portions
of `45bf4444a`, and the focused approval fixture/task correction `773d0fdce`.
Reconstruct scoped changes on current main, not whole historical snapshots.
Retain the four immutable migrations in order:

- `20261014211900_workflow_admission_context`
- `20261014212000_workflow_approval_effect_recovery`
- `20261014220000_workflow_authority_retry`
- `20261014223000_workflow_execution_admission`

Keep corresponding WorkflowRun/ApprovalRequest schema fields, runtime exports,
actual route/service regressions, worker consumers and documentation together.
Current main already supplies selected-team predicates, live entitlement
decisions and exact-version publication locks. Preserve them. Exclude historical
knowledge implementation changes, N39 route extraction, profile retirement and
unrelated request-log changes. Preserve main's existing app continuation sweep
when changing maintenance lifecycle wiring; apply the N42 contribution below
separately.

The Boundaries contribution is only N42: keyset traversal and per-item failure
isolation in `sweepAppConnectionContinuations`, plus the two focused regressions,
task and evidence. Preserve current `settleAppConnectionRequest` behavior and
original authority. Source donors: the sweep hunk of `c6d75b467`, fixtures
`2528df1db`/`b863a7e00`, and evidence `fe6264dd9`/`a816ab040`. Do not copy the
whole final continuation service or bring in unrelated OAuth/UI work.

Existing proof includes Workflow worker19/19, knowledge15/15, API92/93 with the
sole new backlog fixture omission corrected by approval12/12, and N42 real-PG
2/2 at `116227daca`. These are historical source checkpoints, not verification
of this new main-based tree. After source review, allocate one bounded owner for
the shipped Workflow/approval/migration and N42 cases plus affected compilation
through normal Turbo prerequisites. Required CI must pass before merge. There
is no UI/native change in this cut.

Historical DeepCRM decisions without actual presser identity and old runs
without captured starter authority stay intact and fail closed. Their lack of
trustworthy proof does not prevent valid newer work from recovering. Do not
claim those historical records were repaired or substitute another actor.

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

Parent reviewed the existing Workflow owner's22-path checkpoint
`4671d0d974861d0023cd4cc49ef0f3e4797aef7b`, tree
`3a492165e2c2a88af7920c91433634b19189f6c6`, from exact fourth7df/tree764.
Parent independently verified47 complete route registrations/handlers,14 shared
initializers, import/order/provider/context wiring and every committed source
manifest entry, then fast-forwarded and pushed the same freeze on
`fix/sol-audit-route-delivery-20261015`. Workflow retains its original owned tree
and `fix/sol-audit-route-boundaries-delivery-20261015`; earlier branches remain.

The reviewed base had1043-line agent and729-line dashboard route modules.
Their responsibilities now have coherent owners, with no new production module
above358 physical lines. Knowledge-base remains376 lines and byte-identical to
the accepted Documents source. Only the three named size exemptions were removed;
the root lint policy follows the same existing500-code-line cap. Other exemptions
are outside this batch. Current handler text and shared closures are preserved;
no older canonical handler or held identity contract was copied.

After prior explicit releases and fresh combined capacity at16:55:59Z,
Workflow received the sole Nessie allocation: root five static regressions,
the four-file API `test:route-size-boundaries` normal Turbo gate, then normal
API production-source typecheck if green, concurrency1/max5120MiB. Exact clean
STARTACK and zero scoped children were confirmed, with55446/55456 retained.
The generated-client prerequisite then stopped the chain before any gate or
database connection: local Prisma schema/DMMF did not match the frozen source.
Zero tests or compiler jobs ran;605 database compatibility remains unverified.
The owner explicitly released all children without changing source or generating
anything. Parent independently verified the prerequisite manifest and17:00:30Z
release, hashes A99464204205B8DE7EA5376747C3DBC6CE96ED1D4FDE861B2BDA345036B116B8
and A407DB7F760554721365F5DEDFF01B31E13B0589F579FD15B94B51BC7F93AEFD, stored in
the external workflow-20261014 evidence directory. Fresh17:00:56Z combined capacity
then preceded a new same-owner allocation for the existing `pnpm prisma:generate`
once, source/DMMF verification, still-unrun read-only605 checks and the same serial
focused gates if green. No migration, reset, installation or copied client is
authorized. New results and final all-child release remain pending.
That generation subsequently exited0 and produced the previously accepted
EA793629 schema hash and369 models. Complete receipt15/reverse and DisclosureGrant17
DMMF checks passed. The raw-byte comparison stopped before database connection
or gates because Prisma formatting and four declaration reorderings changed the
schema text. Parent independently compared all589 source/generated blocks with
quoted literals preserved and found zero semantic differences or extra blocks.
Both prerequisite stops remain retained; no second generation is authorized.
Parent verified all five raw artifacts and the17:06:42Z all-child release,
ownedRemaining[], zero gates/DBconnections and retained tunnels. After fresh
combined capacity17:15:14Z, the same Workflow owner was allocated only the
still-unrun read-only605 preflight and serial root/API/type checks above at exact467.
Read-only605 checks passed with exact checksums, no failed/extra migrations and
no competing sessions. The root five tests passed; the API gate failed all four
file loads before case bodies because the built DB index re-exported a helper
absent from its old emitted module. All35 prerequisite builds reported success,
none cached; total35/36 tasks,5m32.733s. API typecheck was not started. Parent
verified the raw results and17:23:09Z all-child release, zero owned descendants,
with tunnels retained. The failure is not four executed assertion failures.
The source helper and incremental metadata match, while emitted helper JS/DTS
remain older; snapshots and artifact manifest02028DE71709594A3024A6665EF07F3BCA5A166B35A28DDB3CC3BC73D9628FEF
are retained externally. Workflow now has only a narrow source assignment to
place DB build metadata inside the cached dist/** boundary so it accompanies
its emitted output. Preserve old metadata/artifacts; no cleanup, forced build,
manual emitted export or runtime retry before checkpoint review/fresh allocation.
The passed root5 and Prisma generation must not repeat.

Parent accepted correctionf485ff901950e4fec2ffabcaa6daa057ad6c1bd3/treee209d98c
after reviewing all four paths and cache-chain evidenceD338ADB62941700500549DCC00A5BDC47FB058590370303C265CAE02798AADBB.
The parent delivery branch now contains that exact pushed checkpoint; canonical
reconciliation5216d1272 takes the DB setting and documentation while preserving
its existing route handlers and scoping delivery evidence explicitly.
After Boundary's verified17:24:44Z release and fresh17:32:14Z combined capacity,
Workflow received the sole allocation at exactcleanf485: unchanged read-only
preflight, failed normal four-file API gate and conditional normal production-source
API typecheck, concurrency1/max5120. No root5, generation, forced build or manual
artifact repair repeats. The STARTACK was received. At17:42Z the normal four-file
gate had passed11 cases with no failures/skips/cancellations,36/36Turbo tasks,
8cached,2m30.869s. Parent verified the raw log and all nine output/cache snapshot
hashes: the repaired DB cache now contains matching metadata and emitted exports.
The serial normal API production-source typecheck then passed36/36 tasks,
zero cached,5m57.069s. Parent verified its raw hash80D74A25BC740B584AC5B92C848A2BC072DB451CFEA9BD809C189AB6CAEA7E84
and final17:43:42.9035473Z ALL-CHILD release33E135126C768053DA06D2C526F3F1C664ACB4DC50E30F1DBD286A4E22DC8C5A:
251 PID/creation records, all owned roots/recursive descendants/harness and concrete
compiler-engine-wrapper candidates gone, original tunnels/listeners retained.
Evidence-only b45ddb25f changes the route guide after release; its exact evidence
diff was accepted into canonical without replacing the earlier canonical route
contract. Delivery f485 remains stable to avoid restarting CI for documentation.
PR1345 https://github.com/UnlikeOtherAI/Nessie/pull/1345 is merged and attached at
f485,24paths, with the accepted root5/API11/typecheck/cache proof and explicit
HTTP/in-memory coverage limits. The actual submitted .codex-pr-route-body.md is
retained. Delivery CI38778159864/Desktop38778159948 completed SUCCESS;
owner duplicate38778025784 was automatically cancelled on its evidence push,
so its aggregate failure is not a concrete source failure or accepted pass.
All twelve required current-head checks passed, including delivery aggregate
Test116585764342. Parent merged the same turn at18:03:56Z as
8feafbf3fa06eea1d23e81021b9d35b9eb54a261 and verified that exact fetched main.
MainCI38782516458 completed SUCCESS. Initial automaticDeploy38782516436
completed overallSUCCESS with actual Publish116586203976 and Hetzner116586204755
SKIPPED; that run remains historical evidence, not production proof.
Subsequent automaticDeploy38786855846 completed SUCCESS on exact8fe.
Actual app116601095567/admin116601095596/web116601095598 publication jobs and
Publish verified CI image steps succeeded. Hetzner116602549156 completed its
actual Deploy prebuilt images step at18:42:58Z. Parent fetched and verified the
deployed8fe as exact origin/main. PR1345 is production-confirmed; all six submitted
PRs are delivered. No further completed-batch polling or passing-suite repeat.
No manual workflow action was used; the remaining identity/UOA dependencies below
and broader canonical combined runtime acceptance remain open.
All Nessie runtime allocations are released.
No original45-case/63-case/protocol36/browser/native/provider repeat or
PostgreSQL mutation coverage is claimed. Canonical combined acceptance remains pending.

Canonical source reconciliation subsequently adopted the delivery private-count
and clone registrar separation/order and two added regression sources. Static
TypeScript syntax/AST comparison preserved all56 canonical handler token sequences
and eight later typed-dashboard/Knowledge files; agent composition matches f485.
The canonical56-endpoint regression remains complete. Delivery-only47-source
manifest/checker stay preserved on their delivery branch, not applied to this
different baseline. No compiler program or runtime gate ran for reconciliation;
broader canonical combined runtime remains pending. PR1345's f485 head is unchanged.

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
