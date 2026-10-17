# Realtime resource evaluation

Two generic-gate cells have run; delivery/calls and selector acceptance remain
pending. Actual source/failure receipts are below.
The immutable `938df74f4a`
inbox/realtime/UI/type receipts remain in [the verification guide](realtime-performance.md).
Those runs precede the main `69301bcc43` architecture integration. F25/F40 resource
acceptance, F24/F29 decisions and dependent F26 disposition remain open.

The first immutable `8d114c5e3e` launch passed normal API owner lint/types
(74/74 tasks, 16 cached), scoped five-file ESLint and all 36 normal build
prerequisites. Its focused evaluator TSC failed because the fixture's admitted
actor capture omitted the current API's nullable request context. No resource
cell, fault injection or selector statement started. The failure and complete
logs remain under `PERF-07/resource-tranche-8d114c5e3e-attempt1*` on both hosts.
The correction retains the existing assertion requiring a real admitted user.
New focused-source and resource execution remain pending.

The `5a74413ed0` normal retry passed its focused TSC and all 36 normal build
prerequisites, then stopped before any measured cell: both lifetime controls
failed while installing `node:test` method spies on Prisma proxy delegates.
No fixture write or injected post-write fault started. The two failures, zero
skips and coordinator refusal are retained in
`resource-tranche-5a74413ed0-attempt4*` and its separate fixture-lifetime exit.
The correction uses the repository's existing real Prisma query-extension
pattern. Raw-client query events remain the measurement owner; observers return
the unchanged real query result. The calls resource observer also counts rows
through that supported seam instead of a proxy method spy. It retains numeric
counts, not the result rows. New execution is still required.

The next `0e24f9a9d6` launch stopped at focused TSC: Prisma's extended generic
delegate signature did not match the production `Pick<PrismaClient, 'call'>`.
The observation adapter now explicitly narrows the actual extended call delegate
at that existing collaborator boundary, with no changed argument/result. That
failure and its 36 successful normal builds remain in attempt 5's receipts.

The `bc050c84df` attempt 6 passed focused TSC, six-file ESLint, all 36 normal
build prerequisites and both real-DB fixture lifetime controls. Each fault
control independently found zero remaining owned users/organizations; the
close-failure control preserved the original setup cause. Both generic-gate
cells passed: 5,000 same-key questions loaded once, 5,000 distinct keys loaded
5,000 times; each held 5,000-call expiry control loaded once and refused every
late answer, and a rejected load retried. Distinct-key drained heap grew by
911,632 bytes versus its explicit-GC baseline and remained 912,288 bytes above
baseline after advancing expiry; releasing the gate returned to 6,472 bytes
above baseline. These process observations include instrumentation and are not
private Map cardinality or qualified latency.

The first actual delivery fixture then failed normal signed admission with
503 `UOA_AUTHORIZATION_UNAVAILABLE`, before seeding/measuring delivery. Its
synthetic environment omitted `UOA_JWKS_URL` and `UOA_REDIRECT_URL`, which the
existing team-admin settings loader requires before issuing `/org/me`. The
fixture now supplies both synthetic URLs using the same existing configuration
path as the signed route fixtures. No admission/authority decision changes.
Attempt 6's complete failure, two controls and two cell results are retained
under `resource-tranche-bc050c84df-attempt6*` and
`delivery-resources-bc050c84df-attempt6` on both hosts. Eight resource cells and
all selector cells remain unrun at this checkpoint.

Attempt 7 at `3480e40a79` passed signed admission with the complete configuration,
then the canonical event schema rejected the fixture's `alert.read` payload:
its required `readAt` was missing. The raw Zod failure remains under the attempt
7 receipts; no measured delivery began. The fixture now supplies that timestamp
and validates every seed event with the same authoritative schema before any
INSERT, as well as parsing actual stored rows. No wire schema or production
handling is relaxed. Both cleanup controls and generic-gate cells passed again;
the remaining eight cells and selector proof still need execution.

Attempt 8 at `730db57ad7` passed seven resource cells before the distinct-call
fixture hit the existing one-live-call-per-channel constraint. The failed
fixture incorrectly tried to create 5,000 ringing calls in one channel. The
correction keeps that constraint: distinct-call volume uses 5,000 terminal
`ended` records with accepted invites in one entitled channel, with exact
matching status/revision in the committed events. Single-call and deliberate
expiry cells retain a ringing record. This measures distinct current call
resources, not simultaneous incoming invitations; 5,000 distinct channel scopes
are separately exercised by `delivery-distinct`. No output/expiry assertion,
authority predicate or database constraint was relaxed. Preserve the failed
attempt and its seven successful cells separately from the next full retry.

The test-discovery gate also correctly rejected a `.test.ts` under scripts that
ordinary API tests do not run. These DB07-only checks now live as explicit
evaluator preconditions in `realtime-resource-lifetime.ts`, with the same real
write/cleanup assertions and a separate completed-controls JSON. They are run
by the registered resource coordinator and are not claimed as ordinary package
or CI unit tests. No package glob or CI discovery policy was relaxed; the
test-discovery gate subsequently passed (3,037 files across 41 packages).

Independent review also found fixture failure-lifetime gaps before a fault
probe ran: a sibling user INSERT could succeed without tracked ownership, or
an app-close error could skip database cleanup. The fixture now owns both
random UUIDs before either INSERT, waits for both settlements before handling
failure, attempts every scoped teardown despite an app-close error, and always
restores environment/disconnects. Combined setup/cleanup failure retains the
original setup cause. No existing row was hand-deleted to conceal a failure.

`api/scripts/realtime-resource-lifetime.ts` prepares two dedicated-DB controls
using real Prisma/Fastify instances and real query extensions at this fixture-only
composition seam. One
holds an INSERT while the sibling commits and reports failure; cleanup must wait
and leave both owned users/their org absent. The second wraps real app close to
report failure too, then independently checks zero remaining owned rows and the
preserved original cause. No admission or resource verdict is replaced. Keep
this file in the dedicated evaluator coordinator after its focused typecheck, rather
than ordinary API discovery: the fixture deliberately refuses any database
except DB07. It starts one fresh Node evaluator process before any of the ten measured
children and retains its separate exit receipt. The existing registered task
command is unchanged. These controls are not claimed run before their actual receipt.

## Normal task

Root owns package/Turbo/focused-gate wiring. Registered API task:
`eval:interface-realtime-resources`, command
`node --max-old-space-size=5120 ../node_modules/typescript/bin/tsc --noEmit -p tsconfig.realtime-resources.json && node --expose-gc --import tsx scripts/measure-realtime-resources.ts`.
It needs normal `^build`, cache disabled, private `DATABASE_URL`, the normal
fixture encryption ring and `TZ=UTC`; UI is absent. After registration and
explicit resource admission, invoke from the worktree:

```powershell
pnpm.cmd exec turbo run eval:interface-realtime-resources --filter=@nessie/api --concurrency=1 -- --evidence C:\Users\ondre\Projects\Nessie-evidence\performance-20261016\PERF-07\delivery-resources
```

Use five-GiB heaps, fresh combined Maxis/Fedora/load admission and only the
already-migrated DB07. No reset/migration. The coordinator starts one fresh child
per cell, sequentially, retaining nonzero exits. Children receive the private
environment, not a URL argument. Every child verifies the exact database name
and external evidence directory. No heap dump, inspector/private-closure access,
credential or query parameter is written. The coordinator first runs the
fixture-lifetime controls after focused TSC and before measured child execution.

## Ten isolated cells

| Cell | Actual owner/work | Required controls |
| --- | --- | --- |
| `gate-same`, `gate-distinct` | Production generic gate, 5,000 calls against one or 5,000 keys; explicit-GC baseline/drained/expired/released heaps | Declared load collaborator only. Held issuance expiry refuses 5,000 late answers; a failed question retries. No DB/admission claim. |
| `delivery-same`, `delivery-distinct` | Production user delivery and channel/organization/team predicates over real PG, 5,000 committed fixture notification rows | Original-row ids equal ordered delivered ids; current UOA removal denies delivery after expiry and the next actual signed request is 403. |
| `live-queue` | Production user queue; 5,000 frames behind held UOA then retirement; 5,000 addressed plus 5,000 unrelated frames during hydration | No late retired write/recreated gate, exact addressed pending count, fresh drain preserves original ids and exits hydration. |
| `executor` | 5,000 actual executor-custody reads after bounded team proof | Every event pays real resource authority. Current custody change refuses the next event; no executor TTL cache. |
| `calls-replay-same`, `calls-replay-distinct` | Actual PG selector and calls relational batch for 5,000 rows and one or 5,000 calls | One batch operation/selector statement, observed call/invite rows, original ids and a fresh read after finally releases the batch. |
| `calls-replay-expiry` | Same real selector/batch; forward-only 5,001 ms offset after its first emitted row | Only that row advances delivered coverage, scan position may reach the end, one gap and no per-row calls-query storm. |
| `calls-live-distinct` | 5,000 actual committed notifications/current calls reads | Every distinct resource reads current records. Retired readers start no new read. Heap complements the source-owned 128-record/in-flight cap. |

The fixture uses a real signed session and normal `createRequestAdmission`
through a finite test-only HTTP adapter. It captures only the actor produced by
admission, then exercises delivery with a recording sink; this is not a real SSE
socket/browser proof. Canonical UOA `/org/me` uses the same controlled transport
at admission/delivery, `uoaConfigured:true`, actual request identity and a verified
product subject assertion. Current provider membership decides access. No actor
or allow verdict is substituted. This is not live external-UOA interoperability.

The existing factory accepts optional `ResolveLiveEntitlementsDeps`, unchanged
at its two existing resolver calls. Defaults preserve production composition.
The focused config extends the existing built-declaration configuration, includes
only these five evaluator/support files and existing Fastify augmentation, and
uses no ambient declaration shim. Ordinary API typecheck independently covers
the factory seam; neither typecheck is claimed passed before actual execution.
Channel, executor and calls decisions reuse production owners. No authority
rule, stored-identity fallback or TTL changes. Required inherited User columns
contain synthetic fixture values, never UOA profile copies; this evaluation
does not solve the separately tracked durable identity migration.

## Observations and limits

Each cell records source, Node/host, events/resources, predicate/SQL/UOA counts,
sink frames/bytes/ids, heap/RSS/external memory and descriptive elapsed time.
Child CPU includes fixture setup and GC, rather than pretending to isolate pure
delivery CPU. Same-key delivery records its real event start/finish intervals
and predicate entry points. Question budgets follow the unchanged issuance TTL;
one channel lookup is not asserted solely because a burst has 5,000 rows.
Existing query-log drain markers exclude themselves and retain only query
fingerprints/durations. The calls query observer counts real rows without retaining
them; the ordinary PG statement spy is cleared before drained/disposed heap.
Sinks release checked ids too.

Fresh processes and GC reduce interference; heap differences include fixtures,
instrumentation, allocator and runtime noise. They are not exact private Map
sizes, universal memory bounds or latency proof. Expired generic-gate keys have
no sweep in source: cardinality is source-derived while retained heap/work are
observed. The replay cap does not bound the live queue. The calls cap is also
source-derived; the driver does not inspect its closure. Keep these limits beside
results. Preserve failures before proposing any correction; no new cache,
retention framework, longer TTL or permission fallback is admitted.

## Eleven selector cells

`api/scripts/measure-realtime-replay.ts` retains its paired default: five warm-ups,
thirty alternating samples per variant, bound plans and independent inserted-row
oracle. Structural-only execution is now explicit:

```powershell
pnpm.cmd exec tsx api/scripts/measure-realtime-replay.ts --mode structural --evidence C:\Users\ondre\Projects\Nessie-evidence\performance-20261016\PERF-07\replay-selection-structural
```

That mode runs one statement per variant/cell plus all 22 actual
`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` plans. It records preexisting/fixture
population, checks cursor reset as well as selected ids, and labels elapsed
observations descriptive. Secondary audiences retain explicit different-work
non-equivalence. Neither mode measures admission, delivery/UOA work or actual
network bytes, nor declares itself qualified latency. Normal runtime prerequisites
and reserved DB07/load admission still apply. These selector cells and the ten
resource cells have not run.
