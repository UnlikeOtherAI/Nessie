# Realtime resource evaluation

This is prepared source, not an executed result. The immutable `938df74f4a`
inbox/realtime/UI/type receipts remain in [the verification guide](realtime-performance.md).
Those runs precede the main `69301bcc43` architecture integration. F25/F40 resource
acceptance, F24/F29 decisions and dependent F26 disposition remain open.

## Registered normal task

Root owns package/Turbo/focused-gate wiring. The registered API task is
`eval:interface-realtime-resources`, command
`node --max-old-space-size=5120 ../node_modules/typescript/bin/tsc --noEmit -p tsconfig.realtime-resources.json && node --expose-gc --import tsx scripts/measure-realtime-resources.ts`.
It needs normal `^build`, cache disabled, private `DATABASE_URL`, the normal
fixture encryption ring and `TZ=UTC`; UI is absent. After explicit resource
admission, invoke from the worktree:

```powershell
pnpm.cmd exec turbo run eval:interface-realtime-resources --filter=@nessie/api --concurrency=1 -- --evidence C:\Users\ondre\Projects\Nessie-evidence\performance-20261016\PERF-07\delivery-resources
```

Use five-GiB heaps, fresh combined Maxis/Fedora/load admission and only the
already-migrated DB07. No reset/migration. The coordinator starts one fresh child
per cell, sequentially, retaining nonzero exits. Children receive the private
environment, not a URL argument. Every child verifies the exact database name
and external evidence directory. No heap dump, inspector/private-closure access,
credential or query parameter is written. Execution is coordinated by root;
the final source audit at `b17c33cede` has no completed resource/selector receipt
and does not mark this task passed.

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
only these four evaluator/support files and existing Fastify augmentation, and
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
fingerprints/durations. Calls spies observe real results, then clear those
observations before drained/disposed heap. Sinks release checked ids too.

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
and reserved DB07/load admission still apply. No completed resource or selector
receipt is admitted by this prepared guide.
