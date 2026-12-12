# Workflow and approval recovery delivery

This server-only batch starts at `3dfeb83bcd9004f288f56a52ee5dca3c453eef5c`.
It delivers selected-team workflow mutations and schedule reads (N-12/N-13),
durable approval effects (the recoverable portion of N-14), execution recovery
and retry authority (the recoverable portion of N-16 and N-17), structural
pending capacity (N-18), shared manual-trigger overlap admission (N-19), and
awaited maintenance shutdown (N-41). N-14 and N-16 retain the historical proof
gaps described below. This batch does not close those issues in full.

The owning surfaces remain Workflows, workflow run detail and approval cards.
Their existing start, retry, skip, unblock, cancel and approval actions are the
doorways; this batch introduces no UI. Selected-team predicates apply even to
organisation owners. Retargeting an installation to another team's channel is
refused. Retry attribution records the requester, while execution and operator
continuations retain the original starter's captured authority.

## Runtime contract and dependencies

Manual starts, trigger dispatch and retries share the installation overlap lock.
Running work and pending work with `executionAdmittedAt` reserve capacity.
Withheld work has no admission timestamp; caller-written summary text cannot
claim or release a slot. Maintenance repairs interrupted releases and malformed
jobs using captured execution proof. A new admission rechecks live membership
and roles; retry recovery also checks the actual requester's administration.

Approval resolution writes the actual resolver context and unfinished effect
intent atomically. Inline delivery keeps immediate feedback. Maintenance retries
unfinished effects after a failure or expired five-minute lease; busy checkpoint
continuations stay unfinished. Claim/read failures are isolated per intent.
Never-tried work precedes known authority failures, so a legacy backlog cannot
hide later valid work. Approval expiry has a separate timer and cluster lock.
Shutdown stops all maintenance timers and awaits active bodies before pool close.

Current main already provides selected-team predicates, live UOA entitlement
reads, exact-version approval publication and shared native page locks. Those
implementations remain in place. No Identity, Admin or document Boundary batch
is required for this delivery. Existing app-connection sweeping remains in the
agent-card sweep; N-42 fairness is a separately owned integration change.

The four migration directories are retained byte-for-byte from the reviewed
source, in this order:

1. `20261014211900_workflow_admission_context`
2. `20261014212000_workflow_approval_effect_recovery`
3. `20261014220000_workflow_authority_retry`
4. `20261014223000_workflow_execution_admission`

Requester provenance is captured before execution-payload repair on a fresh
upgrade. Queue triggers preserve authority and capacity for old-writer enqueues
during rolling upgrades. Already-repaired databases cannot recover overwritten
requester evidence by substituting the starter.

## Retained historical authority gaps

Historical DeepCRM decisions without the actual presser's UOA identity reference
remain intact and unavailable for automatic replay. Human runs withheld before
any execution payload may have no starter proof; some already-repaired retries
have lost requester proof. Recovery does not invent these identities, borrow an
operator's authority, or substitute a service actor. Records remain diagnosable
and cancellable. They require trustworthy historical proof or a separately
authorized product recovery flow. These fixes can ship while those specific
records remain unresolved: deferred authority gaps no longer starve valid work.

## Verification boundary

The new-tree focused gate, after resource allocation, is:

```sh
pnpm exec turbo run test:workflow-delivery --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/team-admin --concurrency=1
```

Export an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted test
encryption ring from [the testing standard](../standards/testing.md). Retain
normal `^build`, the 5 GiB compiler bound and uncached database tests. API follows
the worker gate on the same database. The API gate selects workflow admission,
selected-team/reference/continuation controls, fresh/already-repaired migration
orders, requester revocation, real backlog recovery ticks, approval delivery,
expiry and maintenance shutdown. Worker covers overlap, step completion,
completion-follow-up replay and authoring; team-admin covers trigger creation
and type availability. It does
not load the deferred document-creation or reorder tests.

Historical proof is contextual only: the old
`b7b1b1a9d` gate passed worker 19/19 and API 92/93; the sole incomplete approval
backlog fixture was corrected and its scoped gate passed 12/12 at `773d0fdce`.
Those runs do not establish a pass on this reconstructed main-based tree.

## Combined delivery verification, 2026-10-15

Parent-reviewed source `826ba8af8507afc605962dce9140680ef5aaf675`, tree
`4b72f86fd56a24f5020128dcd1830e0a6ed520d8`, combines this Workflow batch with
the separately owned N-42 sweep-fairness batch. Source stayed frozen throughout
the following allocated sequential checks on local Windows Maxis. Compilers
used concurrency one and the 5 GiB heap bound; normal prerequisite chains stayed
intact. API `tsconfig.json` includes production `src` only.

| Check | Actual result | Turbo tasks | Cached | Elapsed |
| --- | --- | --- | --- | --- |
| `test:workflow-delivery`, API | 66 passed, zero failed/skipped/cancelled | 38/38 combined | 31 | 4m18.824s combined |
| `test:workflow-delivery`, worker | 19 passed, zero failed/skipped/cancelled | Included above | Included above | Included above |
| `test:workflow-delivery`, team-admin | 8 passed, zero failed/skipped/cancelled | Included above | Included above | Included above |
| `test:app-recovery-sweep`, API | 2 passed, zero failed/skipped/cancelled | 36/36 | 35 | 2m21.829s |
| `typecheck`, API and normal `^typecheck` | Passed | 36/36 | 9 | 7m11.331s |

The two subsequent commands were
`pnpm exec turbo run test:app-recovery-sweep --filter=@nessie/api --concurrency=1`
and `pnpm exec turbo run typecheck --filter=@nessie/api --concurrency=1`.
Worker `dist` was rebuilt through the first gate's normal `^build`.

Prisma generation (6.19.3) and all 604 migrations passed in the new exclusive
`nessie_recovery_delivery_20261015` database on Fedora's existing `liveness-pg`
service, reached through an owned loopback SSH tunnel. `DATABASE_URL`, `TZ=UTC`
and the public CI test encryption ring were exported for the gates. The retained
606-migration audit database and previous failed records/schemas were untouched.
Database coverage included fresh/already-repaired authority migrations, real
workflow queue and approval recovery, requester revocation, and a real app
continuation beyond 200 retained requests despite independent failures. The
counts above include structural unit cases; they are not all database tests.

After success, a read-only inventory found 604 completed migrations, zero failed
migrations, zero organisations/workflow runs/approvals/app requests and zero
retained migration-test schemas in the new database. Successful fixture teardown
performed its normal scoped cleanup; no failed product item was manually changed.
All verification children exited, the owned SSH tunnel closed and its 55452
listener disappeared. The new database remains available for inspection.

Raw logs are outside the disposable worktree under
`C:/Users/ondre/.codex/audit-evidence/workflow-20261014/`:

| Log | SHA-256 |
| --- | --- |
| `826ba8af8-delivery-prisma.log` | `4aed61ab10032513fe6c5e7e1b4ce92597b75582484d5b2c6fbbee7824c7bccf` |
| `826ba8af8-delivery-migrations.log` | `e5d103599072ea845916c5eeb024881ca6a1398e1ceae83559e22c3a4fe04131` |
| `826ba8af8-workflow-delivery.log` | `b77c0c888304eb63ea9857611392f2df0cc4c8fd0e924e8649fceda4765b2a9f` |
| `826ba8af8-app-recovery-sweep.log` | `99adaa9a0c9c4f52306f4690bc71c48d8a0fc8a54294b3724d860fa5b2d76896` |
| `826ba8af8-api-typecheck.log` | `6893c0f69105bfd7b9cf32d2c54e1a2c9b45bf41e5b30fbfb23b5b297f359fa1` |

Required CI and parent acceptance remain pending. No broader/default suite,
browser/native/UOA test or production deployment was run in this allocation.

## CI completion-consumer fixture correction

PR #1335 CI run `38726106675`, job `116392445061` (worker database shard 1/2),
failed test 327, `completion commit survives a follow-up fault and replays
without duplication`. The assertion expected the injected post-answer publish
fault but parent-workflow continuation first refused missing durable starter
authority. This was a real TAP failure, distinct from expected PostgreSQL errors
elsewhere in that log.

The completion fixture directly inserted a human workflow run with neither
captured execution authority nor a server-authored start job; its installation
also had no selected team. The fixture now assigns its real selected team and
starts through `startWorkflowRunForActor` with the existing seeded owner's actor
context. It then represents the consumed start job and running workflow before
exercising completion. The follow-up must use that original captured authority.
All injected faults and existing completion/replay assertions remain; an added
assertion checks the continuation's original authority. Production authority
checks and historical recovery behavior are unchanged.

Teardown is registered before the first database write. Organisation, user,
child-run and message IDs are preallocated for diagnostics; the canonical start
adds its generated workflow-run ID when available. Setup or assertion failure
prints those known IDs and retains fixture rows. Only a flag set after every
assertion allows transactional scoped deletion. Realtime, pool and Prisma
closure always start and settle in `finally`, including partial setup and
cleanup failure. The running/consumed state setup belongs only to this freshly
started fixture; it does not repair any retained product item.

The full bounded worker gate now includes this affected consumer so future
workflow admission changes cannot omit it. The minimal proposed verification,
pending parent resource allocation, is only:

```sh
pnpm exec turbo run test:workflow-completion-recovery --filter=@nessie/worker --concurrency=1
```

It runs this one actual database case through normal `^build`, with uncached
results and the same exclusive database/TZ/encryption-ring environment. No test,
compiler or database process was started while preparing this correction; the
previous 95-test pass applies only to the frozen source recorded above.

Original CI bytes are retained outside the disposable worktree at
`C:/Users/ondre/.codex/audit-evidence/workflow-20261014/ci-38726106675-worker-db1-116392445061-raw.log`
(621,261 bytes), SHA-256
`dc019246bee9418388494659352e04c59a331ec57cdd4d8a9e3b40c78c3fbba4`.
The sibling `-plain.log` strips terminal control characters for inspection;
the raw file is the original evidence. Required CI recovery remains pending.

## CI authoring-consumer fixture corrections

The same CI run had two additional actual failures:

- Job `116392445128`, API shard 1/3, test 1165: `a branch survives create,
  update, install and the run snapshot` returned null from normal run creation.
  Its actor named only an organisation, so its installation had no selected
  team. The fixture now creates a real owner and selected team before its
  unchanged create/update/install/start roundtrip.
- Job `116392445653`, API shard 2/3, test 1228: `W0 write gate: plaintext in a
  reference binding is rejected` reported a missing rejection at the update
  assertion. Its installation was likewise unbound; selected-team lookup
  returned null before secret validation. The shared secrets fixture now
  creates a real owner and selected team, so the normal update reaches the
  existing secret write gate. Plaintext/config rejection and redaction
  assertions remain intact.

These are fresh fixture corrections; production authorization, installation
selection and secret validation are unchanged. Both affected fixture lifecycles
register teardown before database writes, preallocate/report known IDs, retain
rows after setup/assertion failure, delete only after all assertions succeed,
and always disconnect Prisma. Successful deletion is transactional and scoped
to the fixture's own organisation/user and recorded execution jobs.

The old graph-validation file exceeded 500 lines. Generic graph validation,
classifier validation and the mutation roundtrip now have separate cohesive
test files, sharing the original graph builders and validation issue collector
in `api/test/support/workflow-graph-fixture.ts`. Static TypeScript AST comparison
preserved all 56 assertion calls and all 32 named cases/subcases across the
original graph and secrets tests; every resulting file is below 500 lines.
The moved classifier/generic validation logic is otherwise unchanged.

The bounded API delivery gate now includes the affected consumer files. The
minimal proposed additional gate, pending allocation, is:

```sh
pnpm exec turbo run test:workflow-authoring-recovery --filter=@nessie/api --concurrency=1
```

It selects the one branch roundtrip and all three secrets cases because those
three share the corrected fixture. It keeps normal `^build`, uncached results
and the exclusive database/TZ/encryption-ring environment. Together with the
one-case worker completion gate above, this verifies five affected cases
without repeating the previous 95 tests. Neither gate ran during source repair;
the subsequent allocated results are recorded below.

Original raw logs remain under the external evidence directory recorded above:

| Log | Bytes | SHA-256 |
| --- | --- | --- |
| `ci-38726106675-api-116392445128-raw.log` | 877,911 | `6dcc44eed6fd2a4bb6d05ee4539972b0201cb3c1023c4778532ea7c031d0cbed` |
| `ci-38726106675-api-116392445653-raw.log` | 931,115 | `847c1e0e25f2484a52f1920432a7729bdd3e6e9177769d177950b5b3c2861da1` |

Sibling `-plain.log` files strip terminal control characters. Required aggregate
CI Test recovery and parent acceptance remain pending; no other CI leg was
cancelled or rerun during this repair.

## First allocated correction gate: retained failure

At frozen `61127d40a6124e19dbd77d8c79279dd955200a5d`, tree
`dcc41d88c8bab69fef0466e0c36e91a14925e722`, the worker completion gate ran one
actual case and failed its new authority equality assertion (zero passes,
one failure, zero skips/cancellations; exit 1). Turbo reported 32 successful
tasks of 33, 32 cached prerequisites and 13.216 seconds. The runner duration
was 11,927.2152 ms; the case took 8,433.5744 ms. The API four-case gate did not
start. This is a failed run, not new passing evidence for either correction.

The retained fixture reached the injected memory and post-answer publication
faults and the continuation deduplication assertion. The new equality check
then compared the canonical continuation authority with an unparsed fixture
object containing `actionContext.projectId`. In
`executor/packages/protocol/src/access-context.ts`, `ActionContextSchema` does not declare
`projectId`; its object parser strips that unknown field. The durable authority
loader uses `AuthorizedActionContextSchema.parse`, so the actual continuation
correctly omitted it while preserving actor, roles, organisation, selected
team, request, task, thread and channel. Project scope is a tenant field, not
an action-context field. The fixture now constructs its original authority
through that same schema before calling the canonical starter and omits the
unsupported action-context property. Strict equality and every original
fault/replay assertion remain unchanged; no production schema or parser changed.

The failure-retention guard kept the new fixture intact in the existing
`nessie_recovery_delivery_20261015` database (604 migrations, zero failed
migrations confirmed by the read-only preflight):

- Organisation: `d0ee3c1f-94e4-408c-8a79-47eed218e6f5`
- Owner: `585f6695-2964-4757-bbb3-645ea9ed6d58`
- Mentioned user: `dc906b0d-0792-4a69-b421-26406c5a89e7`
- Child run: `5fbae69b-48db-4902-a4d2-13a27e44cae9`
- Message: `9484010a-6801-41da-a0ab-171cdb5f52e3`
- Workflow run: `3dad469b-7a63-427f-a6a5-d7185bcf6e45`

The raw log `61127d40a-workflow-completion-recovery.log` remains in the external
evidence directory above, SHA-256
`9922f30dc5fbd65a1601b35b20fe3a7b2856a0b78817fab84bf4c8e06fce1b68`.
All owned verification children exited and the owned SSH tunnel (PID 51608)
closed; no 55452 listener remained before the fixture-only correction. No
retained database row or failed fixture was changed. At this point the correction
was unrun; both minimal gates required a new allocation after source review.

## Corrected consumer verification, 2026-10-15

After review and a fresh resource allocation, both minimal gates passed serially
on frozen `f27ed36a7a45bb7aa4b7be6e7e83dda8352e6148`, tree
`f5c0ff51948fdb7130759906c880c4eb380112e6`, on Windows Maxis with the existing
exclusive Fedora database. Normal `^build`, concurrency one, the 5 GiB compiler
bound and `DATABASE_URL`/`TZ=UTC`/CI encryption-ring environment were retained.

| Gate | Actual cases | Exit | Turbo tasks | Cached | Elapsed |
| --- | --- | --- | --- | --- | --- |
| Worker `test:workflow-completion-recovery` | 1 passed, zero failed/skipped/cancelled | 0 | 33/33 | 32 | 12.682s |
| API `test:workflow-authoring-recovery` | 4 passed, zero failed/skipped/cancelled | 0 | 36/36 | 34 | 17.476s |

The completion case took 8,483.0529 ms (runner 11,855.7497 ms), reaching all
original injected-fault/replay assertions and the unchanged strict authority
equality. The API runner took 8,617.3322 ms and covered the graph branch
roundtrip, plaintext/config secret refusal and both redaction cases. These are
five actual passing cases, not database skips or replayed test results.

A read-only database check confirmed 604 completed migrations, zero failed
migrations, and continued presence of the prior failed fixture's organisation
and workflow run. No retained rows, failed schemas or original CI logs were
repaired or deleted. Successful new fixtures performed their scoped teardown.
All owned verification children exited; the owned SSH tunnel (PID 16756) closed
and its 55452 listener disappeared before this evidence update.

Raw logs remain in the external evidence directory above:

| Log | SHA-256 |
| --- | --- |
| `f27ed36a7-workflow-completion-recovery.log` | `b0b119673b90ea50bde93c1131e6287d4d99a883aa1e636f8b3eb48803d664b1` |
| `f27ed36a7-workflow-authoring-recovery.log` | `8d9daa50a359f9772d1ae493b7df685a44a2db5d26798ce716c70bf447fc102c` |

The previous 95-case gates, separate typecheck, generic/classifier validation,
default suites, browser/native and UOA tests were not repeated. Required CI and
parent acceptance remain the delivery gate; this record does not imply a merge
or production deployment.

## Newsletter claim CI correction

CI run `38730586176`, worker database shard 2/2 job `116407305317`, passed
447/448 tests. Its sole failure was test 255, `two workers on one campaign never
hold, or send, the same row`, at the original `newsletter-send.test.ts:135`:
the test required sorted batch counts `[10, 20]` but observed `[14, 16]`.

`worker/src/control/newsletter/recipients.ts` claims using ordered
`FOR UPDATE SKIP LOCKED` scans with a per-statement limit of 20. It does not
serialize entire batches on a campaign lock. Locks acquired by either scan
can make the other skip those rows before either scan has filled its limit.
The 14/16 observation is consistent with exclusive bounded claims; a 10/20
partition is not part of the production contract. No production defect was
established and no production code changed.

The test now observes the actual SQL-returned claim receipts separately for
each worker, without changing statements or results. The existing two-session
barrier keeps either worker from sending until both have claimed. Assertions
require positive batches bounded by 20, exactly 30 unique disjoint/exhaustive
recipient IDs, matching worker-owned email/Message-ID sends once, persisted
sent rows, aggregate address uniqueness/exhaustiveness and the campaign count.
There is no fixed partition, sleep, automatic retry or substituted claim result.

The original 712-line send test file was split cohesively into ordinary send,
send recovery and the single overlap case. All 23 original case names and 133
unrelated assertion AST calls were preserved exactly. Shared test data/read
builders moved into the existing newsletter fixture. Every changed test file
is below 500 lines. Its lifecycle now covers preflight and setup failures,
retains rows and reports IDs on failure, deletes only successful fixture rows in one
transaction and always disconnects Prisma.

The only proposed verification, pending parent allocation, is the focused
`test:newsletter-overlap` Turbo command in the
[newsletter verification contract](../standards/newsletter.md#verification).
It selects one actual database case with normal prerequisites, declared
database/TZ/encryption-ring environment, uncached results and a bounded test
timeout. No newsletter, old 95-case, default, compiler, browser or UOA test was
started during source repair. No retained database or original CI log changed.

The original job bytes remain at
`C:/Users/ondre/.codex/audit-evidence/workflow-20261014/ci-38730586176-worker-db2-116407305317-raw.log`
(574,137 bytes), SHA-256
`420f89252f0b9f24cb471fbd50d5a0fac4137654c2928270049e2852dfafc036`.
The sibling `-plain.log` strips terminal controls for inspection. The correction
was unrun at the source checkpoint; its allocated result follows.

### Allocated newsletter overlap result

At frozen `fdd3332f1808a1a02911a8bf281c8e509311ca92`, tree
`7bee890931f2fcd2c218784ebc1fd71c6bc57a2b`, the normal Turbo
`test:newsletter-overlap --filter=@nessie/worker --concurrency=1` gate passed
one actual PostgreSQL case, zero failures/skips/cancellations, exit 0. Turbo
reported 33/33 successful tasks, 32 cached prerequisites and 5.176 seconds;
the case took 819.1438 ms and the runner 3,979.3394 ms. The proof checked actual
30-recipient claim ownership, disjoint/exhaustive IDs, positive bounded batches,
matching worker-owned sends once, persisted sent rows and the campaign count.
No particular split was required or reported.

The run used Windows Maxis and the existing exclusive Fedora database with
normal `^build`, concurrency one, a 5 GiB heap and exported database/TZ/CI-ring
environment. No migration or reset ran. A final read-only inventory confirmed
604 completed migrations, zero failed migrations and the previous failed
fixture's organisation and workflow run still present. Successful scoped
teardown left zero newsletter campaigns or recipients. All owned verification
children exited; SSH tunnel PID 67052 closed and its 55452 listener disappeared
before this evidence update. No other gate, typecheck, browser or UOA run was
started in this allocation.

Raw log `fdd3332f1-newsletter-overlap.log` remains in the external evidence
directory above, SHA-256
`2c7ac77a0c812ba7a1c679250810fede87404c02a04d29f036fb0a88c8547082`.
Required CI and parent acceptance remain pending.

Document creation receipts, move recovery, Admin editor consumers, source-policy
and attachment locking, N-39 route extraction, and unrelated identity/UI work
are excluded. Browser and native inputs are unchanged. Parent owns integration,
the final delivery diff, PR creation and exact-tree acceptance.
