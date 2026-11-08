# Native Finance integrated storage and authority fixtures

These machine-only regressions update the raw ledger, reader and disclosure fixtures
for the mandatory core-evidence candidate. They enable no writer, route, agent tool,
customer message, public output or bank action. Country acceptance remains prepared
commercial evidence; customer availability is still not_evidenced. The parent owns
candidate execution, canonical migrations, integrated acceptance and user flows.

## Evidence and economic invariants

The shared test helper is
[finance-native-read-evidence.fixture.ts](../../api/test/finance-native-read-evidence.fixture.ts).
It builds synthetic GB completed domestic B2B commercial facts with complete issuer
address/contact, dated VAT status and ordinary UK tax-point evidence, bill-to address,
agreed due terms and the actual registered policies. The original source and opaque
human-authority fixtures remain canonical. Tax-policy evidence UUIDs here are synthetic
commercial references, never human authority or proof of customer delivery. No Czech
responsibility evidence is invented.

Positive document seeds run evaluateFinanceNativeIssueRules or
evaluateFinanceNativeCorrectionRules and assert their real accepted result. They store
the full strict input/result, canonical evidence hash, original-linked correction,
minimum retention, inherited hold and preparation before the closing event. Issuer
versions retain all eleven commercial-profile fields. The supplied amount tuple is
checked in exact bigint minor units against the evaluated result. PostgreSQL
trim_scale removes only trailing zero padding from summed prior-credit components;
no floating-point conversion, tax guess or residual rounding is used.

The multicurrency schedule fixture uses one stable non-VAT GB issuer for its GBP
and EUR documents. It retains the per-currency schedule assertion without pretending
foreign-currency standard VAT or FX is supported. The ordinary registered fixture
and its GBP VAT allocations remain unchanged in purpose. Missing native dispute
coverage still withholds schedule totals.

All original cases remain: scope/FKs, original receipt/key/hash, immutable records,
one invoice per draft across revisions, number rollback, source/destination capacity,
full reversal, refund/cash/credit separation, immutable debtor versus reviewed remap,
server-known/effective history, lock contention, finite read boundaries, permission
independence, original custody and protected output retirement.

The old 0.03 net / 0.01 tax generic case still has an independent integer rounding
oracle: three one-penny corrections allocate tax pennies [0, 1, 0]. The actual
country evaluator must refuse its unsupported first tiny partial without altering
input, while its full exact correction remains supported. Committed partials instead
use the concordant GB 0.15 / 0.03 case. A wrong-tax raw correction deliberately has
no accepted legal result and calls the actual storage capacity validator; it must
fail with cumulative credit rounding conservation. Over-capacity raw negatives use
the same explicitly invalid path and roll back. No mandatory guard is weakened.

## Transaction and authority coverage

The ledger suite checks ordinary cross-action, released, nested and rolled-back savepoints.
Receipts created below a savepoint must retain the top-level pg_current_xact_id,
even when xmin is a child transaction. One retained action fences another action in
that ledger/transaction. Rolling back the entire first savepoint frees its slot and
sequence; a retained replacement still fences the transaction. A new top-level
transaction must succeed and leave the original receipt/event unchanged.

Explicit previous, future and caller-invented writer_transaction_id values must
fail at INSERT with the server-derived identity error, before deferred receipt
completeness could produce a misleading pass. The original released-savepoint
reproducer keeps its diagnostic/commit branch. New two-action probes also commit
and report an unexpectedly accepted pair before failing, preserving that synthetic
failure history. Fixtures close only their own connections/authority transports;
they never delete guarded records, disable triggers or erase prior failed runs.

The disclosure user no longer has a super-admin seed. The suite requires explicit
user and agent native grants. Its added policy-withdrawal case preserves exact
operation/event/issuer rows and the original consumed-source observation after
protected output refuses. Full evidence readback independently verifies hash,
profile and retention/hold, rejects evidence UPDATE/DELETE and recovers the same
original receipt after those refusals. All existing source/sink forgery, destination,
run/tool/sponsor, healthy-successor, expiry and held success/error negatives remain.

## Interfaces and parent execution

No product export or central configuration changes. Existing nativeReadFixture(t)
and createNativeDisclosureFixture() call sites remain valid. nativeReadFixture(t,
false) selects an explicitly non-VAT synthetic issuer; its default stays registered.
Invoice/credit fixture returns now include evidence and issuer for exact readback.
The new helper exports nativeReadIssuer, nativeReadCommercialContent,
nativeReadIssueEvidence, nativeReadCorrectionInput, nativeReadCreditEvidence,
persistNativeReadEvidence, assertNativeReadAmounts and their fixture-only types.
They are not product writers or authority carriers; no barrel registration is needed.

The existing API glob and test:finance-native-read select the new
finance-native-read-evidence.test.ts automatically. Existing test:finance-native-ledger
and test:finance-native-disclosure already select the modified DB files. The narrow
test:finance-native-savepoints name filter selects only the original released case;
the parent must use the full ledger gate for all new transaction cases. No package,
Turbo, focused-catalog or CI file was edited. The parent can link this guide from its
owned Finance catalog without adding another task. No UI or user-visible strings
changed, so no locale registration, screenshot or native build is required here.

On the parent's reserved Maxis host, use the integrated revision, generated Prisma
and an exclusive migrated clients_finance database with the exact corrected initial,
policy and core-evidence candidate bytes. Export DATABASE_URL, TZ=UTC, the hosted
test encryption ring and TURBO_FORCE=true. Run through the existing Turbo dependency
path with compiler concurrency one and the documented heap bounds:

- test:finance-native-ledger --filter=@nessie/schemas --filter=@nessie/api
- test:finance-native-read --filter=@nessie/api
- test:finance-native-disclosure --filter=@nessie/schemas --filter=@nessie/runtime --filter=@nessie/worker --filter=@nessie/api

Confirm DB cases execute rather than skip. Check raw completeness, actual trigger
errors, new-transaction success, immutable retained rows and unchanged candidate
hashes. Keep the worker-before-API ordering on a shared database. Preserve the
previous failed savepoint ledger and all diagnostics; a corrected rerun is additional
evidence. These fixture checks do not establish commit-fence serialization for
policy/run/tool mutations, protected artifact delivery, legal availability or enabled
user flows. Those remain their owners' integrated acceptance responsibilities.

## Worker verification record

Prepared worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-d8465102.
Branch: t3/d8465102. Initial status: clean. Required and observed base:
37660de36560fa645cba1f03c2a42e2455a7389d. All writes remain in this checkout.
ChatterBox is unavailable; no board, reservation or inbox result is claimed.

Minis source checks use the existing dependency tree through an ignored node_modules
junction; no install ran. TypeScript 5.9.3 syntax transformation and unchanged
repository ESLint 10.2.0 use only the seven owned TypeScript files. The isolated
strict program checks the evidence fixture and its authored unit file against the
actual narrow Finance schemas, country rules and money implementation (two roots,
206 source files). It uses a typed declaration for the core evidence verifier so it
does not load the generated Prisma/runtime graph. This is source QA, not a package
typecheck or runtime result. Heaps are bounded to 256 MiB for lint and 384 MiB for
isolated source QA. Whitespace/scope review also uses git diff --check. All seven syntax checks and
ESLint files passed with no diagnostics/warnings; isolated source QA reported zero
diagnostics across 206 sources, and whitespace review passed.

All authored package, PostgreSQL and authority tests are UNEXECUTED by this worker.
No Turbo, build, generation, install, DB, server, browser, native, PDF or SSH heavy
job ran here. SQL statements, concurrency behavior and generated-client compatibility
remain unverified until the parent executes them on Maxis. No candidate or canonical
migration, product source, shared config, acceptance checklist, release record, PR
or merge is part of this tranche.

## Candidate names after SQL probe 18

All nine files parsed and executed on Maxis PostgreSQL 16.15 with artifacts-r3.
The drift comparison found five additional FK/index names caused by PostgreSQL
truncation. The separate integration-r2 candidate retains the complete integration
guard and renames those keys to the Prisma names. Use it instead of the original
integration candidate; retain the earlier source and reports. Maxis run 19
executed all nine files with this revision and found no Prisma drift beyond the
pristine canonical baseline.
The naming repair is not permission, finalization or migration acceptance.
