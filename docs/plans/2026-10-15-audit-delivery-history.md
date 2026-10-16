# Audit remediation delivery history

This preserves completed delivery evidence moved intact from the
[current delivery plan](2026-10-15-audit-delivery-batches.md).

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

Return to the [current delivery queue](2026-10-15-audit-delivery-batches.md#delivery-priority-and-next-stage-plan).

### Delivered next-stage component: N-38 dashboard request typing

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

Delivery CI38818032376 subsequently passed, including all eight test legs and
actual aggregate Test116715300783. All12 current-head required checks were
independently confirmed green, and parent merged PR1354 in the same turn at
22:58:23Z as73a3467756995e59bfe0101afef98ccec5b14f36. Fetched origin/main was
that exact merge; ancestry verification passed. The actual tenth PR body records
the accepted proof and merge. MainCI38820648599/mainDesktop38820648662 and
automaticDeploy38820648705 started22:58:26Z. Follow automatic promotion to
actual app/admin/web publications and Hetzner deployment, retaining any skipped
wake; a skipped overall-success run does not establish production completion.
The next-stage remaining-component list and precise upstream holds above remain
in force. No new runtime, passing repeat, broad audit or whole-issue closure.

Initial automatic Deploy38820648705 completed overall success with gate116716386050
passed, but actual publication116716481181 and Hetzner116716481758 skipped.
That wake is retained and is not production completion. Main CI and the
subsequent automatic promotion were followed without manual workflow action.

Main CI38820648599 and automatic Deploy38823097091 subsequently succeeded.
The actual web/admin/app publication jobs116724220403/116724220477/116724221099
passed; their publication steps ended23:22:25Z/23:22:20Z/23:25:44Z respectively.
Hetzner116725458844 explicitly targeted73a3467756995e59bfe0101afef98ccec5b14f36;
its Deploy prebuilt images step passed23:29:57Z and the job ended23:29:59Z.
The workflow metadata head was newer main795189774, so commit-filtered run
discovery initially missed it. The selected deployment SHA is the evidence;
discover future promotions by workflow and selected SHA, not metadata alone.
At23:33Z parent fetched origin/main7951897749ead23e79833cfa56e5cf9d60d0e5fe
and verified deployed73a ancestry with exit0. This completes all ten submitted
deliveries. Next, reconcile one existing remaining component from the scoped
plan above, recording its exact source and missing acceptance or prerequisite.
No broader runtime, new audit, cleanup or whole-finding closure is implied.

Return to the [current delivery queue](2026-10-15-audit-delivery-batches.md#delivery-priority-and-next-stage-plan).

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

Return to the [current delivery queue](2026-10-15-audit-delivery-batches.md#delivery-priority-and-next-stage-plan).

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

Return to the [current delivery queue](2026-10-15-audit-delivery-batches.md#delivery-priority-and-next-stage-plan).

## Tracker history: N-37 descriptor delivery

Seven completed progress records moved intact from the canonical tracker at `1e1bb8ca12e9744b00c6344478aec9d3e224540e`. Original block: 6413 UTF-8 bytes, SHA-256 `b1ab71f7c0fe571763b92d9214443806d52c8cc913ccd931ac88f44710b1f3d0`. Later status is recorded in the current delivery queue; historical pending statements below retain their original context.

- N-37 PR1356 production-confirmed: automaticDeploy38832052742 SUCCESS, actual admin116752871873/web116752871910/app116752871930 publication steps/jobs SUCCESS. App step00:57:04Z/job00:57:06Z; actual Hetzner116753884343 explicitly deployed merge38f67cb479a709b99fd1b35eb62aa9159382b82a with Deploy prebuilt images SUCCESS01:00:56Z/job01:00:59Z. Parent fetched exactorigin/main38f67cb47 at01:03Z and verified deployed ancestry. All11 submitted batches are merged/attached/production-confirmed. Next source-only N-41 shutdown-barrier checkpointc8c8e4309, limited to maintenance-timers/api-maintenance/index shutdown wiring and its focused test; determine remaining source and missing bounded-drain/idempotent-recovery acceptance before any extraction/allocation. No completed polls, repeated checks, runtime allocation, cleanup or issue closure. All105 issue rows unchanged2closed103open.

- N-37 PR1356 MERGED/ATTACHED at2026-10-16T00:53:22Z as38f67cb479a709b99fd1b35eb62aa9159382b82a after all12 current-head checks passed on accepted66e4118/tree3d5. Actual parent delivery CI38829377066 SUCCESS includes all8 test legs and aggregate Test116751687841; Desktop38829377070 SUCCESS. Parent verified current checks and merged the same turn, fetched exactorigin/main38f67cb47 and verified ancestry. MainCI38832052892 IN_PROGRESS and automaticDeploy38832052742 QUEUED; actual3publicationsteps/HetznerDeployprebuiltimages/overallSUCCESS/deployedmainancestry remain pending. All runtime RELEASED; no repeated passing gates, head push, new allocation, manual workflow action or whole-issue closure. All105 issue rows unchanged2closed103open.

- Eleventh delivery PR1356 is OPEN/ATTACHED from parent fix/sol-audit-descriptor-integration-20261016 at accepted66e4118dd32ff47928c7bc089940d3c36d78dc84/tree3d5b5bb1ab883321992f62212738a2490a0afc6d; actual body .codex-pr-descriptor-body.md preserved. Delivery CI38829377066/Desktop38829377070 started00:25:16Z and are pending; owner CI38828061043 sharesSHA and must not substitute for actual delivery aggregate Test. Local47/47/compiler/worker-build proof is accepted and all runtime released. Next all12 current-head checks/actual delivery Test, same-turn merge, automatic actual3publications/Hetzner step/main ancestry. Prior10 PRs remain production-confirmed; no completed polls/local repeats/head pushes or whole-issue closure.105 rows2closed103open.

- N-37 corrected local proof accepted on66e4118dd32ff47928c7bc089940d3c36d78dc84/tree3d5b5bb1ab883321992f62212738a2490a0afc6d:47/47 focused cases (11MCP/11API/25worker), zero failures/skips/cancellations, Turbo38/38tasks32cached1m19.7s; API/worker typecheck36/36tasks4cached5m37.44s. Actual worker build3aaf58f563569f01 and source compilers MCPfb2cdd36a3554beb/workera99e7c6bb93bc06a/API76cbfc7182b5c3b9 ran normally. Parent verified all9 artifact lengths/hashes, exit0 results and ALL-CHILD00:22:23/followup00:22:40 release:26 observed identities gone, roots/wrappers/listeners empty, original tunnels intact. Reviewed guide-only42edb3179 evidence integrated; frozen delivery66 unchanged, prior84192 failure retained. This is controlled-fixture/compiler acceptance, not live UOA/provider/DB or broad canonical proof. All Nessie slots released; next parent coherent PR/all12 checks/actual Test/merge/promotion. Completed N29 record moved intact to linked history in2cbd5de79, original anchor retained, moved blockSHA353a032d9edbdcc657fc086be229b4dcba3fb8dc3218461a6bd570152db84873. All105 issue rows unchanged2closed103open.

- N-37 first allocated gate failed a new fixture expectation on84192/tree54e0: MCP10pass/1fail/0skip, Turbo33/35tasks2cached4m44s; API/worker tests, worker build and typechecks were not reached. Parent independently verified all8 raw artifacts and ALL-CHILD00:06:56/followup00:07:12 release:16 observed identities gone, roots/wrappers/listeners empty, original tunnels intact. Main's primitive intentionally distinguishes omitted output from explicit null; production is unchanged. Preserved guide-only evidence2e79 and reviewed source-only correction66e4118dd32ff47928c7bc089940d3c36d78dc84/tree3d5b5bb1ab883321992f62212738a2490a0afc6d change only the new test/guide, pin both independently verified legacy digests and retain every stale-grant assertion. Exact test/guide integrated canonically; all6 production blobs unchanged. Corrected acceptance and worker build remain UNRUN; a new allocation requires fresh combined capacity. All Nessie runtime slots released; no PR or whole-issue closure,105 rows2closed103open.

- N-37 extraction reviewed: Boundary pushed84192ee6bd93053dcd07c072701c78dc749af984/tree54e0a82ea2a0627374b564bf371c37942ba11801 directly atop795189774. Parent reviewed all14 paths and independently confirmed unchanged main presenter/signature, policy transaction, Apps access and worker scope-reader suffixes; helper is exactfce4e65f. Seven descriptor compatibility groups and the stronger stale-consent card assertion are authored; normal Turbo task selects existing consumer tests without modifying them. Parent integrates the seven test/task/guide support paths into canonical without replacing its later production contracts; newer main focused-gates signpost remains in delivery. Static checks pass, runtime/typechecks/worker build remain UNRUN pending the sole allocation after fresh combined capacity. No new PR or whole-issue closure; all105 rows remain2closed103open.

- N-37 source-only reconciliation: recorded c6d75b46791e9d0409d577684aed48b355df89bb (owner7a74cd57a), canonical b7bee325b7 versus main7951897749. A coherent six-production-path descriptor extraction remains: shared converter/export plus the four recorded callers. Fingerprint, annotation projection and tool-access primitives are byte-identical to main; preserve main entitlement/recovery signatures and transaction structure, excluding separate canonical prepared-read/transaction/catalogue changes. The next-stage plan records exact blobs and missing name/fingerprint/consumer acceptance, normal changed-package typechecks and worker build. Existing Boundary owner received source-only extraction/proof-preparation instructions; delivery freeze and acknowledgement are pending, with no runtime allocation. Prior MCP11/worker16 boundary passes do not substitute for this extracted component's acceptance. No tests/builds, PR, cleanup or issue closure; all105 issue rows remain2closed103open.

Return to the [current tracker](2026-10-14-astra-audit-remediation.md#current-progress).

### Remaining delivery: N-37 persisted connector descriptors

Parent reconciled recorded checkpoint `c6d75b46791e9d0409d577684aed48b355df89bb`
(owner `7a74cd57a`) at canonical `b7bee325b7e530bf439ceefa2b0b1249bf943a29`
against fetched main `7951897749ead23e79833cfa56e5cf9d60d0e5fe`.
Unlike N-30/N-31, this component has an unshipped source delta: one shared
descriptor converter and its four existing callers. Its extraction is six
production paths, with no new surface, grant, schema or upstream UOA dependency.

| Production path | Canonical blob | Main blob / extraction |
| --- | --- | --- |
| `packages/mcp-manage/src/mcp-registry-descriptor.ts` | `fce4e65ff408acbd5a2ac9f6a7b4e191c928516c` | Absent; add the converter |
| `packages/mcp-manage/src/index.ts` | `ba4baeee4b1102d1309634d942b77158602ab1c8` | `7ddc521d6076b70fa699accbf4a1e42c84b67c89`; add only the descriptor export |
| `api/src/services/app-connection-request-presenter.ts` | `28616f5fb9c0c8f50be6458f73c6bb0e4f035c69` | `91a85a4181ad75e4a5f844f330bceab6d716ed0c`; replace only descriptor conversion |
| `packages/mcp-manage/src/apps/app-agent-access.ts` | `3c02b2f50e70f26cd757df6dcd45ee421362d0f5` | `b0379a9c1ea0b721919bf7039713042646c9a520`; replace descriptor conversion |
| `packages/mcp-manage/src/agent-tool-policy-registry.ts` | `fc2b70462bc0a84206a97ac53809d8502f52cc69` | `0eabb0d77622552cb4f44e4c7bf092f53d869c78`; replace only descriptor conversion |
| `worker/src/run/mcp-registry-row.ts` | `ff412e343dff9ea76d995a55227b0a5e79197f24` | `89c8f6b08a42df16bf83b969d72f73a82d6c4593`; retain the existing adapter exports |

Three direct primitives are identical on both trees: `mcp-tool-grant-fingerprint.ts`
(`407520cc6a05979207e27b6a57a052e21ceb269c`), `mcp-tool-registry-projection.ts`
(`a722cd23a6baf8d948e575bc12c281cc7d555bf5`) and `mcp-tool-access.ts`
(`536f46ac3e7c6bd26c748b58f885012a70ed6af9`). The converter retains configured
tool-name precedence, the existing last-colon fallback, malformed/null handling,
namespaced descriptor annotations and the same fingerprint inputs. Apps,
connection cards, grant creation and worker dispatch remain its consumers.

Preserve main's presenter entitlement/recovery signature and policy transaction
structure. The canonical `prepareAppConnectionPresenterRead`/`entitlementDeps`,
`setAgentToolPoliciesForRegistryEntriesInTransaction` and separate
`agent-tool-catalog-access` export are outside this extraction. Copying those
whole files would mix separate checkpoints into the descriptor refactor.

Missing acceptance is a reviewed extraction freeze, focused name/fingerprint
compatibility coverage and current consumer checks for Apps access, request-card
availability, protected grants and worker tool availability, including stale
descriptor refusal. Existing candidate tests are `app-agent-access-explicit-grant`,
`app-connection-request-presenter`, `protected-mcp-tool-grants` and `mcp-toolset`.
The prior MCP 11-case boundary task selects instance/probe tests, and the prior
worker 16-case task selects agent configuration/catalogue/access tests; neither
is fresh acceptance of this extracted descriptor component. Normal changed-package
typechecks and the required worker build remain unrun for the new delivery.
No browser surface changed. Required PR CI, merge and actual production promotion
follow accepted local proof; no issue closure follows source reconciliation alone.

The existing Boundary owner was sent this source-only extraction and focused
proof-preparation task in its existing worktree, preserving its dashboard branch
and artifacts. The request is not an owner acknowledgement or runtime allocation.
Tests, compilers, builds, installation, generation, databases and servers remain
unallocated until parent review of a clean pushed freeze, prior all-child release
and fresh combined Maxis/Fedora capacity. All Nessie runtime slots remain released.

The owner subsequently pushed source freeze
`84192ee6bd93053dcd07c072701c78dc749af984`, tree
`54e0a82ea2a0627374b564bf371c37942ba11801`, directly atop the reviewed main
`7951897749ead23e79833cfa56e5cf9d60d0e5fe`. Parent reviewed all14 paths:
six production paths, two test files, three package manifests, one Turbo task
and two documentation paths. The shared helper is the exact recorded blob.
Independent suffix comparisons confirm the complete presenter reader/signature,
policy batch transaction, Apps access body and worker registry/scope reader match
main. The separate canonical entitlement/transaction changes were not extracted.

Seven new descriptor test groups cover exact configured names, malformed names,
the fixed legacy digest, namespaced annotations, all five descriptor inputs,
stale/denied grants and historic metadata. The existing request-card case now
checks configured-name precedence and stale-description refusal. Existing Apps,
protected-grant and worker consumer tests are selected without altering them.
The task retains normal `^build`, disables test caching and uses serial file
execution. Owner static ESLint/diff/Markdown/discovery checks passed; tests,
compilers and builds remain unrun and are not inferred from those checks.

Parent integrates the reviewed test/task additions and
[delivery guide](../testing/connector-descriptor-delivery.md) into canonical,
whose descriptor implementation already exists, preserving its later contracts.
The additional `focused-gates.md` signpost belongs to the newer main documentation
and remains in the delivery tree; canonical uses this plan's guide link.
The first bounded Maxis allocation on exact84192ee6/tree54e0a82e stopped at a
new fixture expectation: absent output schema was incorrectly equated with
explicit null. MCP ran11 cases,10pass/1fail/0skip; Turbo33/35tasks,2cached,4m44s.
MCP build executed cache miss160fcdf4b9b920ee; API/worker tests and worker build
were not reached, and typechecks never started. The unchanged main fingerprint
primitive omits undefined object keys and retains explicit null. Parent verified
all8 raw artifact lengths/hashes and read the failure and explicit ALL-CHILD
release00:06:56.4073699Z/followup00:07:12.2964632Z: all16 observed identities
gone, roots/wrappers/listeners empty, original SSH35564/50340 intact.

Guide-only failure evidence2e79aa4316604dd9988d57a6dda747c8d070852d remains on a
separate preserved branch. The same owner then pushed source-only correction
`66e4118dd32ff47928c7bc089940d3c36d78dc84`, tree
`3d5b5bb1ab883321992f62212738a2490a0afc6d`. Only the new test and guide changed;
all6 production blobs match84192. Parent independently computed both fixed
legacy digests, reviewed all9 malformed-metadata cases against both output
forms and their explicit distinction, and integrated the exact test/guide blobs.
Configured-name, annotation and stale-grant assertions remain intact. The guide
retains failed evidence and marks the corrected candidate UNRUN.

The separate allocation on exact66e4118/tree3d5 passed after fresh combined
Maxis/Fedora capacity and a clean pushed source freeze. Focused tests passed
47/47 (MCP11, API11, worker25), zero failures/skips/cancellations: normal Turbo
38/38tasks,32cached,1m19.7s. API/worker typecheck passed36/36tasks,4cached,5m37.44s.
Worker build actually compiled through API's normal `^build` prerequisite at
cache miss3aaf58f563569f01. MCP/worker/API compilers actually ran at
fb2cdd36a3554beb/a99e7c6bb93bc06a/76cbfc7182b5c3b9 respectively. Normal
dependencies/generated client/cache and serial5120MiB limits were retained.

Parent verified all9 raw artifact sizes/hashes, both exit0 results and explicit
ALL-CHILD00:22:23.5285702Z/followup00:22:40.1671786Z: all26 observed PID/creation
identities gone, roots/wrappers/recursive children/engines/listeners empty,
original SSH35564/50340 and55446/55456 preserved. Manifest1432bytesSHA
`bdd999f3ab3db6038c84a302a5a254f57d1add79ed19de1983394c1b2dc92b12`.
Guide-only evidence42edb3179aaf7c21687de851a5fd6b7443bea2ef was reviewed and
integrated without changing frozen delivery66. Failed84192 evidence remains
intact. This accepts selected controlled fixtures and changed-package compilers,
not live DB/UOA/provider or broader canonical execution. All runtime is released.
[PR1356](https://github.com/UnlikeOtherAI/Nessie/pull/1356) is open and attached
from parent `fix/sol-audit-descriptor-integration-20261016`, frozen at the exact
accepted66e4118/tree3d5. The actual eleventh body is preserved as
`.codex-pr-descriptor-body.md`. Delivery CI38829377066 and Desktop38829377070
started00:25:16Z on that head and remain pending. Owner CI38828061043 shares
the SHA; its passing check names cannot replace the delivery run's actual
aggregate Test. Require all12 current-head checks and actual delivery Test,
merge in the same turn when green, then verify automatic publication/deploy
and main ancestry. No new head push, local repeat or runtime allocation is
needed. N-37 and the overall issue counts remain open and unchanged.

At 2026-10-16 00:53:22 UTC, PR1356 merged as
`38f67cb479a709b99fd1b35eb62aa9159382b82a` after all twelve current-head checks
passed on exact66/tree3d5. Parent delivery CI38829377066 succeeded, including
all eight test legs and actual aggregate Test116751687841; Desktop38829377070
succeeded. Parent verified the current checks and merged in the same turn,
then fetched exact origin/main38f67cb47 and verified merge ancestry.
Main CI38832052892 is in progress and automatic Deploy38832052742 is queued.
Production remains pending actual three image publications, the Hetzner
Deploy prebuilt images step, overall success and deployed-main ancestry.
Next follow only automatic promotion; completed delivery CI/Desktop and local
gates must not repeat. All runtime remains released, with no issue closure.

Automatic Deploy38832052742 then completed SUCCESS. Actual admin116752871873,
web116752871910 and app116752871930 publication jobs and their Publish verified
CI image steps all succeeded; app step00:57:04Z/job00:57:06Z.
Actual Hetzner116753884343 explicitly deployed merge38f67cb479a709b99fd1b35eb62aa9159382b82a:
Deploy prebuilt images step SUCCESS01:00:56Z, job SUCCESS01:00:59Z.
At01:03Z parent fetched exactorigin/main38f67cb47 and verified deployed ancestry.
PR1356 is production-confirmed, completing all eleven submitted batches.
No further polling of its main CI, delivery CI/Desktop or deployment is needed.
The next source-only N-41 checkpoint is scoped above; broader canonical
acceptance and issue-level closure remain open.

<!-- End of preserved N-37 delivery record. -->

## Tracker history: N-42 app recovery delivery

- N-42 PR1357 PRODUCTION-CONFIRMED: automatic Deploy38839069555 SUCCESS, actual admin116774781666/web116774781668 publication steps/jobs passed02:11:23Z/02:11:25Z; app116774781683 step02:13:50Z/job02:13:53Z passed. Actual Hetzner116775597647 explicitly deployed844aa5d5d3d868a1ef53a24a12f305ee02d7f8be; Deploy prebuilt images stepSUCCESS02:18:05Z/jobSUCCESS02:18:08Z. Parent fetched exact main844aa5d5 at02:20Z and verified deployed ancestry. All12submitted PRs now merged/attached/production-confirmed; twelfth body updated with actual production evidence. Next source-only scope is existing N-40 recorded identity checkpoint and voice credential/direct Ledger-disclosure dependencies; no comparison/allocation yet. No completed polls, passing repeats, new owner, runtime or whole-issue closure. All105 issue rows/114 checkbox lines unchanged2closed103open.

- N-42 PR1357 MERGED/ATTACHED at2026-10-16T02:10:34Z as844aa5d5d3d868a1ef53a24a12f305ee02d7f8be from exact14602ad78/tree280d4c963. Parent CI38836820217 SUCCESS with all8 test legs and actual aggregate Test116774535579 SUCCESS02:10:07Z; Desktop38836820048 SUCCESS. Parent freshly verified all12 current-head required checks and unchanged mergeable head, merged in the same turn, fetched exact main844aa5d5 and verified ancestry. Automatic Deploy38839069555 is in progress; actual publications/Hetzner promotion remain pending. Twelve PRs merged, prior eleven production-confirmed. AllNessieruntimeRELEASED; no repeated passing gates, completed CI polls, new allocation or whole-issue closure. All105 issue rows/114 checkbox lines unchanged2closed103open.

- N-42 local acceptance VERIFIED and PR1357 OPEN/ATTACHED exact14602ad788d4780a2cfa84c4ed9eb5c8774a2c4b/tree280d4c963c606a6863bca3a521751620d775dd3f. API5/5inclrealPG+worker2/2zero fail/skip/cancel,37/37tasks34cached38.633s; MCP11/11unchanged-input proof retained withoutrepeat. API/worker typechecks36/36tasks33cached1m22.75s, actualworkerbuild ee8147fa0aa36b44 and MCP6b30d38b5a5a4b24/worker d24c353d507e0371/API869afaca5fad29fc compilers executed. Parent verifiedALL9rawartifact sizes/SHA,manifest1432SHA9f348015aed8e98bcb60bd9cfe54cd4c35cc2734b4a653fe04cd10ffa6896661, and ALLCHILD01:49:10/followup01:49:39 all24identitiesgone/emptyrootswrappersremaininglisteners/originalSSHpreserved. Guide-only7a9f9acd6 reviewed/integrated preserving firstfailure. AllNessieruntimeRELEASED;owneridle. ParentCI38836820217running,Desktop38836820048SUCCESS; requireactualparentaggregateTest and12currentheadchecks beforemerge,thenautomaticpromotion. Twelfthsubmittedbody preserved. No passingrepeat/newallocation/wholeissueclosure;105issues2closed103open unchanged.

- N-42 corrected freeze14602ad788d4780a2cfa84c4ed9eb5c8774a2c4b/tree280d4c963c606a6863bca3a521751620d775dd3f reviewed: ONLYworker fixture branded-ID reuse+guide17+/1-,no casts/production/MCP changes. Parent delivery FF/pushed and correction integrated while retaining f742 failure guide. MCP11/11 accepted for unchanged inputs; no repeat. Fresh01:45:29-30combinedcapacity Maxis25.60GiB/CPU2%,Fedora9505MiB/5787swapfree/allPSI0/100%idle supports separately allocated missingAPI+worker tests then conditionalcompilers/actualworkerbuild to sameowner; START confirms exact clean freeze/oldroots0/originalSSHpreserved,results pending. Completed N37 plan record moved INTACT to linkedhistory 10499bytesSHAc55c1b4e675c277dd5502d102e87c8fd96025abf371806dd39efa9f20f0d0a57, oldhistoryexactprefix/originalanchorretained. All105issuerows/114checkboxesunchanged2closed103open.

- N-42 first c94/tree8699 allocation STOPPED exit2 at01:39:10Z: normal worker build cacheMISS452ae46488fbeade failed TS2345 in the new no-team fixture after it rebuilt OrganizationId as a plain string. MCP buildMISS76246931adb5cfe4 and11/11tests passed0fail/skip/cancel;35/37Turbo tasks33cached34.717s. API/realPG and typechecks never started; worker cases unproven. Parent verified all7 artifact sizes/SHA and explicit ALLCHILD01:40:14/followup01:40:32 (12identitiesgone,roots/wrappers/listeners/remaining arrays empty,originalSSH preserved). Manifest1109bytesSHA88c5d3649764033c2b59619eb33f9732d738f3f78e74ff491669c0264bf32a8b. Evidence-onlyf742ed699 guide reviewed/integrated; failure outputs retained, noPGrowscreated. Runtime RELEASED. Same owner authorized source-only branded-ID fixture correction; no retry allocated. Preserve unchanged MCP proof; next gate after reviewed freeze/freshcapacity selects missing API+worker only, then compilers/actual worker build. All105issuerows/114checkboxesunchanged2closed103open.

- N-42 parent source review accepted c94c041064cf934d851526094f1b6f9e0d32a227/tree8699cdfb888ecfe60e57feed42fd1f637adec51b directly atop main38f67cb47:23paths/12production+11support. Identical parent delivery branch pushed; reviewed support integrated without replacing later canonical production. Receipt-only continuation and6 stable dependency/fairness blobs independently verified. New-tree runtime remains pending. Fresh01:37combinedcapacity and prior all-child releases support one bounded allocation to the same Boundary owner for focused API/MCP/worker tests then API/worker compilers and actual prerequisite worker build; START acknowledged exact frozen tree, old owned roots/wrappers0 and original SSH/listeners preserved; results pending. Failed rows retained and all-child release required. Provisioning source/compiler coverage only; no provider/liveUOA/fairness repeat/newDB/whole-issue closure. See the [freeze and allocation](2026-10-15-audit-delivery-batches.md#n-42-reviewed-delivery-freeze-and-focused-allocation). All105 issue rows/114 checkbox lines unchanged2closed103open.

- N-42 source-only reconciliation at canonicala8eef2db0 versus main38f67cb47 is complete: original 1,082-character sweep and both fairness test blobs match main; no fairness extraction or repeat. Remaining saved-actor/selected-team recovery group spans12 direct production paths and focused API/MCP/worker callers. Main already provides the opaque receipt and credential-scope APIs; no new upstream endpoint prerequisite was found. Preserve newer main role/team normalization, route comments and grant transactions; do not copy whole canonical files. Exact assembled-tree scoped acceptance remains pending; historical API9/9/MCP11/11 are not a new-tree pass. See the [bounded N-42 plan](2026-10-15-audit-delivery-batches.md#source-reconciliation-n-42-app-recovery-and-selected-team-probes). Next source-only preparation with the existing Boundary owner; no runtime/new owner/whole-issue closure. Completed route-delivery evidence moved intact to linked history, 8629 bytes SHAbdf780120185946a4c3e8b83b7cccfba225c00ad9294a01c390b22479006d665, original anchor and old history prefix preserved. All105 issue rows/114 checkbox lines remain unchanged2closed103open.

<!-- End of preserved N-42 tracker delivery records. -->

## Plan history: N-42 app recovery delivery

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


## Tracker history: N-40 preflight and pending exception

- N-40 read-only prerequisites verified on frozenf768/tree6bdf: owned generated client lacks the voice field; database605 has all existing checksums matching but lacks12 of source617 migrations and the voice column. No foreign sessions, extras, checksum differences or unfinished migrations. No rows/schema changed. Parent matched all4 first-preflight and10 DB-metadata artifact hashes, accepted releases02:51:16/31 and02:56:05/19; all Nessie runtime RELEASED. Exact missing identities and proposed one fresh isolated verification DB are in [voice authority evidence](../testing/voice-authority.md#proposed-isolated-verification-awaiting-the-requested-exception). The existing no-new-DB/migrations restriction requires a specific human exception; no duplicate question or automatic mutation. Existing protected605/606/611, all failures and twelve delivered PRs remain intact.

- N-40 prepared delivery reviewed at f7683117b9b513d2107c47b3a6e2d70a79314244/tree6bdf18b0a84fec2bd8bcff4b143450c641057389, exact base844aa5d5. Parent pushed the same freeze on fix/sol-audit-voice-authority-integration-20261016; no PR/runtime acceptance. Original24-path scope and migratione5df2d59c preserved. Parent-requested fixture cleanup is atomic after successful assertions, failed rows/IDs retained and always-disconnect; guide uses concurrency1. Reviewed tests/tasks/guide and voice-only typed hook seam integrated while retaining later canonical agent/error, authority-test and voice contracts. Historical Identity DB605/client evidence lacks this voice migration/field; current migration-ledger/client compatibility remains a separate read-only prerequisite before deploy/generation or gate allocation. All105issues/114checkboxes unchanged2closed103open; no UOA/provider/native proof.

- N-40 source reconciliation COMPLETE atcanonical3da49f848 versus deployedmain844aa5d5, recorded1dcf18c58/baseb65ad07d9: credential blobcc3e42dae remains distinct frommain27c4c8fb6. Ten-path server scope includes provenance schema/immutable migration, mint/rotation, live selected-team producer chain, voice-only503mapping and both reply disclosure lanes. Main Ledger/session and disclosure-reader inputs preserved; no profile/U3/tool-idempotency/agent-credential/PATCH additions. Exact-tree migration/legacy reprovisioning/authority/rotation/HTTP-recovery acceptance remains missing; no runtime or whole-issue closure. Existing Identity acknowledged clean sameownedtree/source-only branch from844aa5d5; final pushed manifest pending. See [bounded N-40 plan](2026-10-15-audit-delivery-batches.md#source-reconciliation-n-40-voice-device-authority). Seven completed N42 progress records moved INTACT to linkedhistory,6820bytesSHAeeadd1e98f81e7d22302d4a6886fd5a718f8715e6d6dc84e8ad439cfd8096634,oldhistoryexactprefix preserved. All105issuerows/114checkboxes unchanged2closed103open.

Move integrity: the N-42 plan block retains10821bytes, SHA256
b01f24446fdc97ccf24a28ddf9eb51c71f3a30df22719d93c322837393a653c5.
The N-40 tracker block retains2856bytes, SHA256
bcba71da2bea22df58ffba0c05557b0cda51207e6c2b41f4d54b4743ed64cfa5.
The earlier history prefix, plan anchors and all114checkbox lines are unchanged.
