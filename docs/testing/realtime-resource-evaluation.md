# Realtime resource evaluation

At `85278a33dd`, all ten isolated resource cells, both real-database fixture
cleanup controls, eleven selector cells and 22 actual plans passed. This is
work-count/resource evidence, not final F25/F40 or latency acceptance. Sparse
full-routing selection still has a measured scan-cost concern below.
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
That attempt supplied no resource/selector execution; later receipts are below.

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
counts, not the result rows. Later execution is recorded below.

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

## Actual resource counts at 85278a33dd

Maxis ran the normal task with a five-GiB heap/concurrency one, dedicated DB07,
normal encryption fixture/TZ and all 36 real `^build` prerequisites: 37/37 tasks,
zero cache hits, exit 0. Focused evaluator TSC and six-file ESLint also passed.
The unchanged lockfile SHA256 is
`0e31f2cc424c2a0fb0728928a8fc409077a2106f2cb48a4631805b7de8b5a6ae`.
Admission recorded 77.38 GiB free, host CPU 3%, Fedora CPU 0%/12 GiB assigned.
Those are admission observations, not a qualified timing reservation. These
are evaluator cells/preconditions, not an ordinary package-test count.

| Cell (5,000 events/questions unless stated) | Actual reads/work | Output |
| --- | --- | --- |
| Generic same/distinct key | 1 / 5,000 loads; each held 5,000-call expiry uses 1 load and refuses all late answers; rejection retries | No DB/admission claim |
| Delivery same channel | 6 Prisma SQL; team/channel/org/UOA loads 1 each | 5,000 exact ordered IDs, 1,060,000 formatter bytes |
| Delivery 5,000 channels | 10,025 Prisma SQL; 5,000 channel checks; team/org/UOA loads 6 each | 5,000 exact IDs, 1,060,000 bytes |
| Held live then retired | 3 SQL, 1 held team load, all 5,000 promises settle | 0 late writes |
| Hydration queue | 10,000 offered, only 5,000 addressed retained; queue 0 SQL, drain 6 SQL | 5,000 exact IDs, 1,060,390 bytes |
| Executor custody | 20,043 SQL for the initial 5,000 events; 5,000 direct custody reads | 5,000 frames, 1,465,000 bytes; changed custody denies next event (5 SQL) |
| Calls replay, same resource | 1 calls operation materializes 1 call/invite; 10 Prisma SQL plus 1 selector statement | 5,000 exact IDs, 1,615,000 bytes |
| Calls replay, 5,000 terminal resources | 1 calls operation materializes 5,000 calls/invites; 10 Prisma SQL plus 1 selector | 5,000 exact IDs, 1,605,000 bytes |
| Calls replay expiry | 1 calls operation, 16 Prisma SQL plus 1 selector | 1 real ID then 1 gap; scanned position reaches last row, delivered position stays first |
| Calls live, 5,000 terminal resources | 5,000 calls operations, 5,000 calls/invites; 20,063 Prisma SQL, team/channel/org/UOA loads 10 each | 5,000 exact IDs, 1,605,000 bytes; retired reader 0 SQL |

Formatter bytes are observed sink frames, not actual network transfer. The
distinct-call fixture is terminal calls in one channel, not 5,000 simultaneous
rings or distinct channels. Logical calls operations and actual SQL statements
are separate denominators. Call cells publish `call.updated`; they do not prove
incoming-dialog/sound recovery or the current-invites HTTP read. The synthetic
ringing record has a 30-minute ring expiry to isolate the unchanged five-second
delivery-proof expiry. Those product flows require their separate controls.
A post-replay live authorization performs four SQL
queries, proving the batch was released; a disposed calls owner performs zero.
The explicit expiry cell has one gap and no per-event calls-query fallback.
Both delivery cells also deny further output after real controlled UOA team
removal plus issuance expiry; the next actual signed request returns 403.
The five-second TTL was unchanged, and real-clock refresh counts remain visible.

Generic distinct-key heap is 911,704 bytes above its explicit-GC baseline after
drain, 912,360 after advancing expiry, and 6,472 after releasing the gate. Source
has no expired-distinct-key sweep: this is not a bounded-cardinality claim.
Held-live process heap grows 7,186,680 bytes while 5,000 evaluator promises wait.
After retirement it is below its earlier baseline. Replay distinct-call drained
heap is 1,533,768 bytes above baseline; live-call drained heap is 119,536 below.
These include fixture, query-log, evaluator and GC effects. Negative deltas do
not mean allocation-free delivery. The 128 live-call-record cap is source-derived;
no private Map sizes or universal queue/heap bounds were observed or invented.

The post-run independent reader found zero resource organizations, replay
organizations and synthetic resource users. Neither failed fixtures nor the
successful run required manual row removal. Both hosts retain raw evidence in
`PERF-07/delivery-resources-85278a33dd-attempt9`,
`replay-selection-85278a33dd-structural-attempt9` and
`resource-tranche-85278a33dd-attempt9*`. The cleanup receipt is
`resource-fixture-after-85278-success.json`. Failed attempts 6–8 retain their
own raw outputs and a separate hash inventory; they are not overwritten by GREEN.

## Actual selector plans and remaining cost

The selector fixture has 60,040 rows across 14 scoped organizations, with zero
preexisting rows: 20,000 first-audience rows, 20,000 secondary-audience rows,
20,000 unrelated rows across ten organizations, 40 small-target rows and one
empty organization. All eleven independent inserted-ID/cursor assertions pass;
one read per variant/cell (zero warm-ups) plus 22 actual
`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` plans ran. Each selected read makes one
SQL statement. Selected event payloads are 100/99/0 rows for large cold/resumed/
empty positions, 10/9/0 for the small target, and zero for empty logs. Each payload
is 540 bytes. The candidate additionally finds 100/99 secondary-audience rows
which frozen selection misses; those two cells are explicitly different work,
not equivalent performance comparisons. Other nine cells select the same rows.

| Representative cold plan | Frozen root shared hits | Candidate hits | Candidate event heap rows examined |
| --- | --- | --- | --- |
| First audience, 20,000 org rows / 100 matches | 106 | 2,182 | 20,000; 19,900 removed by filter |
| Secondary audience, 20,000 / 100 matches | 6 (0 matches) | 2,182 | 20,000; 19,900 removed |
| Small target, 40 org rows amid 60,040 total | 10 | 7 | 40; 30 removed |
| Empty organization | 2 | 2 | 0 |

All these plans have zero shared read blocks: this is cached-buffer work, not
a cold-disk claim. First-audience cold selection invokes the JSON scope scan
19,900 times; secondary cold invokes it 20,000 times. The first empty-after-last
candidate returns zero events yet visits an organization index bitmap of 20,000
entries and a global-id bitmap of 40,040; its root has 131 hits versus frozen 6.
Inclusive buffers and nested plan visits must not be added as distinct rows.
Raw plans and per-node summaries retain those differences.

The 5,001 limit bounds returned candidates, not rows/scopes examined. This is
an open measured replay-selection cost, not an assertion of universally bounded
SQL work or an accepted latency regression magnitude. Current retention,
single-MVCC cursor validation and complete-original-audience candidate coverage
remain mandatory. A next narrow design candidate is an indexable full-routing
superset at this runtime owner plus an index on the existing routing column,
retaining existing first-scope indexes and NULL/unknown-version compatibility.
No index, migration, policy change or predicate rewrite is admitted/implemented
by this receipt. Owner review, semantic equivalence, migration cost and the same
sparse/empty/secondary plans must precede any such change. Qualified paired
timing remains separate; one descriptive sample cannot accept a speed target.

`resource-cost-summary-85278a33dd.json` and
`replay-cost-plan-summary-85278a33dd.json` summarize raw counts/heap/per-node plans.
The adjacent `summarize-resource-counts-85278.js` is artifact analysis only.
`resource-tranche-85278a33dd-attempt9-sha256.json` inventories 27 raw/summary
artifacts (8,180,568 bytes); independent Maxis verification against the local
Minis manifest reports zero mismatches in
`resource-tranche-85278a33dd-cross-host-verification.json`. Failed attempts 6–8
have their separate 38-file manifest, not a successful-evaluation receipt.

## Architecture review of this resource tranche

Production reuses the existing realtime-entitlements factory and canonical
`ResolveLiveEntitlementsDeps` transport seam. Its optional default `{}` is
forwarded unchanged to both existing resolver calls; ordinary production
composition, authorization predicates, five-second bound and direct executor
custody remain unchanged. Normal API owner lint/types passed at `8d114c5e3e`
(74/74 tasks); that production file is blob-identical at measured `85278a33dd`.
Focused script TSC and scoped ESLint independently cover the later evaluator
changes. There is no ambient shim, route-dependency cast or fabricated actor.

The fixture owns temporary resources and failure cleanup; real Prisma query
extensions reuse an existing observation pattern and preserve every actual
query/result. That replaces unsupported proxy method spies, without a new
cache or policy owner. The finite fixture-only HTTP adapter obtains normal
admission rather than adding a production capability or alternate identity
path. All current scope decisions remain at canonical UOA/team/channel/call/
executor owners. Synthetic required legacy User fields are fixture data, not
copied UOA profiles or an identity-migration solution. No board revision store,
delta protocol, permission metadata or new persistence abstraction is added.

The substantive evaluator correction is explicit: distinct-call volume uses
terminal records because the real database forbids multiple live calls in one
channel. It preserves the 5,000-resource denominator and all original output/
expiry assertions; it does not establish simultaneous-invite behavior. Resource
work proves its declared collaborator/sink boundary, not live external-UOA,
actual SSE sockets, rolling-client compatibility or rendered flows. Sparse
selection work and source-derived unswept gate cardinality remain visible for
owner disposition instead of being described as bounded or solved.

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
resource cells ran at the source and boundary above. Their structural result
does not replace current-main owning tests, actual HTTP/SSE/browser/rolling
flows, root manual inspection, F29 idle/reveal/Back/pull measurement or F24/F26
maintenance admission. Those acceptance requirements remain open.
