# Schedule correctness source review

Three source defects remain: an allocation identity can reduce two invoices, the output schema admits a false complete-zero result after unresolved association, and the calendar adapter loses the BCE era at the accepted lower date boundary. The main arithmetic oracle and the challenged current-date controls behaved as specified. This is a review of a callable pure machine foundation, not acceptance of a live financial reader, schedule surface or forecast.

## Reviewed revision and ownership

- Owned worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-8f599ed2.
- Branch: t3/finance-schedule-review.
- Exact clean starting HEAD and reviewed product revision: 8db9ace690a9cfec9b0beb19073faad82df87a5d.
- Owned change: this report only. No product fix, quota change, shared gate, evaluations.md or build-progress.md edit.
- Coordinator: <t3-thread://v2/eb999823-c6c5-421a-9f37-1f940b56989a/d8c3be83-f7ba-4336-ad26-a89c2cff7ecf>.
- Coordinator-owned Maxis verification remains frozen at 13ca6d20b4dc4cdbfbde576557fbe20697584693; this reviewer did not access that checkout.

Read AGENTS.md, the accepted plan's README, architecture, experience, operations, forecasting, implementation, decisions and evaluation contracts; its final forecasting review; the schedule, money, capability and focused verification guides; relevant testing rules; and the schema/kernel/calendar/projection/fixture/test source. Copy follows [Unslop](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md), blob 354fe6c1020d41673b3615a80cd2da2f74339f18, read through the GitHub connector after unauthenticated gh could not fetch it. Source line references below name the reviewed revision, before any coordinator remedy.

## Findings

### SCHED-01 — P2: one allocation identity can reduce two destination invoices

**Source:** api/src/services/finance-schedule/validation.ts:117 builds revision uniqueness from documentId, kind, allocationId and version. api/src/services/finance-schedule/projection.ts:11 validates original allocation identity only within the current document. There is no cross-document ownership check for an allocation in the same source.

**Reproduced:** Start with two distinct native obligations A and B, each GBP 120, in the same issuer/ledger/source/generation. Both have explicit zero dispute and known-unassigned association. Give each a payment allocation for GBP 20 with the same allocationId allocation-1, settlementDocumentId receipt-1 and settlementDocumentVersion 1. Use distinct event IDs p and B-p, version 1, effective/known time 2026-11-07T10:00:00.000Z and sequence 10. Refresh both exact document and component event manifests; keep all declared coverage complete through the origin sequence 20.

Observed result: state complete, A outstanding GBP 100, B outstanding GBP 100, aggregate GBP 200. The same source allocation has reduced debt twice. Two GBP 120 obligations with one actual GBP 20 allocation have aggregate GBP 220; the contradictory input should refuse rather than choose a destination or silently deduplicate. A control with distinct allocation IDs one and two against the same receipt legitimately returned GBP 200.

**Minimal remedy:** Bind each source/kind/allocationId to one immutable destination document across the supplied history, preserving that destination for reversal events too. Refuse contradictory ownership with invalid_event_history. Do not deduplicate by settlementDocumentId: one receipt can legitimately fund several distinct allocations. If any provider uses document-local allocation IDs, its normaliser must explicitly construct the canonical compound identity; the public contract must say so. The native example uses one ledger allocation identity, not two documented local namespaces.

**Boundary:** This is a structurally contradictory-history validation gap. It is not evidence of a faulty live allocation transaction: W07 writers, source capacity and immutable debtor/issuer/ledger admission are not implemented by this calculator. Those caller obligations do not make the duplicated supplied identity consistent.

**Unchecked durable regression:** Extend api/test/finance-schedule.test.ts with the two-document duplicate identity and reversal-destination cases, plus the distinct-allocation/same-receipt positive control. Keep MONEY-001/003/004 and FORECAST-001/020 unchecked until their real ledger and supported flow evidence exists.

### SCHED-02 — P2: output validation can turn unresolved client membership into exact zero

**Source:** api/src/services/finance-schedule/index.ts:72 correctly blocks financialComplete when an association_unresolved exclusion exists. packages/schemas/src/finance-schedule.ts:175 checks source watermarks, and :180 through :206 checks numeric reconciliation/completeness, but does not apply that exclusion barrier.

**Reproduced:** Use the one-invoice GBP 120 input, request an exact FinanceClientRef, remove its association event and update the component event manifest. The calculator correctly returns partial, no contributions, association_unresolved and reconciliation { state: incomplete, currencies: null }. Source coverage, population coverage and freshness remain complete because the missing required document state is a distinct problem.

Clone that output and change only:

~~~ts
state: 'complete_zero',
reconciliation: { state: 'exact', currencies: [] },
~~~

FinanceScheduleOutputSchema.safeParse returns success. The unresolved association exclusion and population.documentIds containing A are still present. Thus the public output contract accepts the exact-zero claim that the integrated missing-association fix deliberately withholds. Empty currency arithmetic vacuously reconciles.

**Minimal remedy:** Reject exact reconciliation whenever association_unresolved is present, including complete and complete_zero states. Retain the calculator's existing guard. Add a schema regression that transforms the actual missing-association result exactly as above; do not repair this by inserting the unknown obligation into a named client's contribution list.

**Boundary:** The current calculator produces the correct partial result. This defect is in the exported output validator and its claimed consistency guarantee, not a demonstrated HTTP/authorization leak. A parsed output is never independent proof of authorized population completeness or permission.

**Unchecked durable regression:** Add the forged-output rejection beside api/test/finance-schedule.test.ts:137 and preserve the integrated behavior at api/test/finance-schedule-time.test.ts:182. FORECAST-003/015/020 remain unchecked.

### SCHED-03 — P3: a supported instant can become a wrong CE business date

**Source:** packages/schemas/src/finance-schedule.ts:14 accepts dates from year 0001; :23 accepts the matching exact UTC instant. api/src/services/finance-schedule/calendar.ts:15 requests year/month/day without era, then :20 assembles those parts into a CE date. :29 validates the assembled string, which cannot detect the lost era.

**Reproduced on Node v24.17.0 / tzdb 2026b:** businessDateAt('0001-01-01T00:00:00.000Z', 'America/New_York') returns 0001-12-31. The actual local calendar date is in the preceding BCE year and is outside this schema's representable CE date range. Intl reports year 1 plus a BCE era; dropping that era fabricates a date almost a year after the instant.

A full source-interface input at that instant, with matching complete watermarks, eligible events, a GBP 120 invoice due 0001-01-01 and buckets [0001-12-31,0002-01-07), returns complete, businessDate 0001-12-31 and overdue GBP 120. It should refuse an unrepresentable local business date.

**Minimal remedy:** Request and inspect the formatter's era and reject BCE/out-of-range results, or explicitly restrict the supported instant/calendar range so conversion cannot cross it. Do not silently shift the year. Preserve rejection at the upper year boundary too.

**Boundary:** This is a real bug within the exported accepted range, with low practical impact on current invoices. The reviewed 2026 London DST/date controls passed; this does not invalidate those observations.

**Unchecked durable regression:** Add lower/upper representability cases in api/test/finance-schedule-time.test.ts, including this instant/zone and a positive-zone conversion past 9999. Keep FORECAST-002/021 unchecked.

## Counterexamples that are caller contracts, not new kernel defects

| Challenge | Observed/source behavior | Required interpretation |
| --- | --- | --- |
| Incomplete authorized population | population.coverage partial produced partial, reconciliation incomplete/currencies null, while the fully known invoice contribution retained its exact GBP 120. | Authorized does not mean exhaustive. Never label an incomplete authorized population complete, and never expose the known-subset sum as the client's/team's exact total. |
| Self-consistent omitted population | From the A–E oracle, keep only A and its events, refresh manifests, falsely retain complete coverage. Result is complete GBP 50; true fixture debt is GBP 320 plus EUR 100. Mark the same population partial and totals are withheld. | This demonstrates the declared trust boundary, not an undiscovered permission bypass. Set equality can prove agreement between supplied lists, not discover omitted B–E. A complete source page or caller_authorised literal supplies no completeness/authorization proof. |
| Five separate coverage streams | Mark each of principal/payment/credit/dispute/association partial in turn. Each returned partial with null exact aggregate and null contribution outstanding. | Do not combine successful invoice pagination with an unknown payment or credit stream. Explicitly empty streams require an authoritative completeness assertion too. |
| Source watermark/manifest | Event IDs must equal supplied per-kind source events; missing event membership refused manifest_mismatch. Duplicate source generation, changed event generation and duplicate document-stream version refused. | Watermarks are caller evidence statements. effectiveThrough/knownThrough/committedSequence and eventIds do not prove upstream pagination, immutable history, committed transaction isolation or generation stability. |
| Native snapshot versus providers | Native origins must share one sequence; provider sequences must be null. | A provider source has its own generation/coverage evidence. Neither null sequence nor a common cutoff establishes an atomic distributed snapshot. A generation race must be caught by the reader and retried or marked incomplete. |
| Economic mirrors | Same canonical issuer/ledger/document under a different local/source ID and issuer configuration version refused duplicate_economic_identity. | This assumes the reader already resolved the canonical writer. A native/provider pair left under different ledgers can still count twice; unknown correlation must keep coverage incomplete. Do not infer aliases from matching amounts, dates, filenames or CRM labels. |
| Line correction and settlement capacities | W09 receives gross principal and accepted allocation events, not original invoice lines, source balances, immutable economic debtor or settlement beneficiary records. | Accepted line IDs/component capacity, cumulative correction history, compatible debtor/issuer/ledger, third-party attribution and transaction races remain W07/finance-money caller admission. A valid balance cannot prove those facts. No extra profile/identity store is required. |
| Dispute normalization | Gross dispute 40 with an active disputed reduction 20 yields remaining disputed 20. Replacing disputedGross with raw current zero refuses; normalized disputedGross 20 yields remaining disputed zero. | This is the documented gross-dispute-minus-active-splits basis, not an additional subtraction bug. A provider exposing only unexplained current disputed outstanding must normalize from authoritative history or remain incomplete. |
| Revision selection | Principal/dispute/association use highest eligible version; allocation originals are immutable and reversals are linked. | The normaliser must supply those version semantics. This is not arbitrary latest-effective-wins state selection. Mutable provider snapshots cannot be passed as repeated allocate events or invented original versions. |
| Fixed offset zone | Node accepted timeZone +01:00 and returned a complete result; an unknown zone refused. | Intl acceptance alone does not prove the guide's IANA-zone precondition. Future configuration admission must establish the intended canonical business zone; a matching tzdbVersion is not that validation. No silent browser/host zone substitution was observed. |

The minimal completeness remedy is at the future admitted reader: finish pagination for the accessible population, capture separate component coverage and per-source generation, freeze a genuine native committed snapshot, and preserve the coverage evidence with the run. Supply partial/unavailable when any of those facts is unknown. Do not add a second authorization system to this pure function or infer hidden population counts to repair missing evidence.

## Arithmetic, dates and scenario controls actually observed

The four successful bounded direct-source invocations called the exported calculation, schema, calendar and capability interfaces over fictional input. These are smoke observations, not execution of the committed package tests.

| Control | Actual result |
| --- | --- |
| A–E deterministic oracle | GBP 320.00 = week 1 50.00 + week 2 200.00 + overdue 30.00 + unplaced 40.00; EUR 100.00 separately, buckets 100.00/0.00. Input JSON stayed unchanged. |
| Overdue/dispute split | GBP 100 gross, 40 disputed, 20 explicitly undisputed payment → outstanding 80, overdue 40, disputed 40, dated buckets zero. |
| Unknown split | GBP 120 less payment 20 with null disputedReduction → partial, exact outstanding 100 entirely unresolved. Arithmetic reconciliation remains exact; the schedule partition is not complete. |
| Reversal | Exact reversal of a GBP 20 allocation restored GBP 120 outstanding. A repeated original allocation ID within the same document refused invalid_event_history. |
| Refusals | Negative payment, payment 121 against principal 120 and EUR payment against GBP principal refused invalid_financial_components. Oversized per-currency aggregate refused amount_out_of_range. |
| Issued immutability | A known later issued gross edit 120→100 and a contractual due-date edit 10→17 November each refused invalid_financial_components. |
| As-of known time | Monday-effective/Friday-known GBP 20 payment left Tuesday at 120 and Friday at 100. This is a new input/run, not durable saved-run storage or restatement verification. |
| Exact-origin native tie | Payment at the exact cutoff was included with origin sequence 20 (100 outstanding) and excluded with sequence 19 (120 outstanding). |
| Opening versus future event | GBP 100 due today, receipt 20 at 10:00, receipt 30 at 16:00 after the 15:00 origin → opening 80 in today's bucket; later receipt excluded. No future cash label was generated. |
| Half-open dates | 6 November overdue; 7 November in bucket 1; 14 November in bucket 2; 21 November outside horizon. No overdue rollover. |
| London DST | 29 March 00:30Z→29 March; 29 March 23:30Z→30 March; 24 October 23:30Z→25 October; 25 October 23:30Z→25 October. No calendar environment changes were made. |
| Date/tzdb errors | 2000-02-29 accepted; 1900-02-29 rejected. Missing pinned tzdb refused tzdb_version_unavailable; unknown timeZone refused calendar_unavailable. |
| Date-only scenario | Assumption moved A from contractual 10 November to schedule 17 November, target assumed_receivables, GBP 120 unchanged. Removing the scenario reproduced the original result and original input JSON; source due date stayed 10 November. |
| Unsupported output | contractual_receivables calculation_only; cash_amount_prediction, learned_collection_date, learned_risk and commercial_pipeline unsupported; fx_reporting unavailable. |

No unsupported learned amount/date/risk/pipeline/FX result may be inferred from these controls. The 0.85 EUR→GBP reporting conversion remains unimplemented, not a tested GBP 85 capability. Date assumptions do not validate probability or FX scenarios, learned timing, risk or cash intervals.

## Historical and outcome restrictions

A through-watermark without the source's required point-in-time history is insufficient for backtesting. Current paid status, present CRM association or an unexplained current dispute balance cannot be backfilled into an old origin. Native immutable event capture must start with the first W07 writes; current-state-only providers remain historically unsupported until observed versioned history exists. First-observed/known time must be real observation evidence, never copied from effective time merely to make an old run complete.

The calculator neither persists original runs nor enforces the restatement label or later read authorization. The caller must retain immutable input snapshots/digests and label a corrected run. InputDigest hashes the full validated input, including excluded evidence and array order; it is neither a permission token nor a semantic equality proof for independently assembled/permuted populations. Adding later-known excluded events can change the digest even if opening arithmetic is unchanged. Compare candidate and baselines using the same frozen permitted exposure/target manifests, not merely equal totals.

W09 has no outcome-label builder. FORECAST-021's full 80-opening/30-future-cash oracle and FORECAST-017's maturation/reversal behavior therefore remain unproven. The future target must exclude the morning 20 and any receipt already included at the exact-origin sequence, exclude later-invoice/unapplied money, count credits as exposure reduction rather than cash, attribute refunds/reversals under the frozen policy, and allow negative net cash. Test elapsed [origin,end) 168/720/2160-hour windows independently of local date buckets, including both DST changes and exact endpoints. Source-completeness evidence plus the frozen observation lag, initially at least 14 calendar days, is required before scoring; a passed horizon/lag alone cannot turn an incomplete feed into zero.

## Durable unchecked fixture handoff

These are proposed regression specifications in this report. No test file or acceptance register was edited, and none of these boxes records a package or product-flow pass.

- [ ] SC-01: api/test/finance-schedule.test.ts — SCHED-01 cross-invoice allocation identity/reversal rejection and valid distinct allocations sharing a receipt.
- [ ] SC-02: api/test/finance-schedule.test.ts and packages/schemas/src/__tests__/finance-schedule.test.ts — SCHED-02 forged exact-zero output rejection, preserving partial/no-contribution behavior for missing association.
- [ ] SC-03: api/test/finance-schedule-time.test.ts — SCHED-03 local BCE/upper-bound refusal, plus valid boundary controls and explicit supported-zone contract.
- [ ] SC-04: api/test/finance-schedule-time.test.ts — exact GBP 100/20/30 origin fixture, known/effective/sequence ties, and original-versus-restated manifests. The future label implementation must separately prove the disjoint GBP 30 target.
- [ ] SC-05: future authoritative reader/HTTP tests — truncate the accessible population or any financial stream, race generation during pagination, and inject unresolved mirror correlation. Assert partial/unavailable, no exact client/team total and no hidden counts; recover through the real reader without hand-editing source history.
- [ ] SC-06: future W07/W10 tests — native line/correction/settlement compatibility and observable cash labels against identical frozen manifests, including credit-only zero cash, refund-negative outcomes, delayed observation and unavailable current-state-only historical sources.

Existing focused files are api/test/finance-schedule.test.ts, api/test/finance-schedule-time.test.ts, api/test/finance-schedule.fixture.ts and packages/schemas/src/__tests__/finance-schedule.test.ts. Adjacent arithmetic files are api/test/finance-money{,-credit,-settlement}.test.ts and packages/schemas/src/__tests__/finance-money.test.ts. Issuer anchors are covered by packages/schemas/src/__tests__/finance-issuer.test.ts. They were inspected, not run as package suites here.

The coordinator owns the registered [focused gates](../../../testing/focused-gates/clients-finance.md). After remedies and an approved Maxis reservation, use test:finance-schedule with @nessie/schemas and @nessie/api through Turbo, DATABASE_URL exported, TZ=UTC and concurrency 1. Use the corresponding finance-money/contracts gates for changed anchors. No result in this source review substitutes for that package verification or the downstream admitted-reader/user-flow evidence.

## Execution limits and handoff evidence

Environment: Windows Minis; Node v24.17.0, tzdb 2026b, TypeScript 5.9.3 and Zod 3.25.76. Initial shell execution failed before process creation with Access is denied (OS error 5). The installed Node REPL fs/execFile fallback performed source reads, bounded child processes and scoped Git operations.

Four successful source-smoke child invocations used node --max-old-space-size=256 with a 20-second timeout each and completed in under one second each. Node synchronous hooks transpiled the reviewed TypeScript in memory, mapped schema subpaths to this worktree's source, and loaded installed TypeScript/Zod read-only from C:/Users/ondre/Projects/Nessie/node_modules. The validation module's umbrella-schema import was mapped directly to its actual finance-issuer source export; no unrelated schema barrel or dist build was loaded. One initial loader attempt failed with recursive zod resolution before any smoke result; resolving the installed module path before registering the hook corrected that harness error. No file was emitted or dependency/tool configuration changed. These probes do not verify normal package resolution, semantic typechecking or the full committed test harness.

Not run: installs, package/Turbo tests, package builds/typechecks, DB/migrations/transactions, servers, browser/Playwright/native flows, live provider/UOA/CRM reads, model fitting/admission or CI. No calendar environment or protected source data changed. All 117 central evaluations remain unchecked. This report changes no rendered UI, so it supplies no screenshots and claims no rendered-flow evidence.

Documentation checks passed: git diff --cached --check; node --max-old-space-size=128 scripts/lint-markdown-structure.mjs for 1,333 tracked Markdown files; eight fully qualified source line references within file bounds; and all relative Markdown links resolved. The central register still has 117 unchecked cases and zero checked cases. The staged file list contained only this report.

No native ChatterBox tools were exposed; registration and directed-inbox checks were unavailable and no identity was invented. No heavy resource reservation, remote Maxis operation, subagent, PR, merge or cleanup was performed. Final commit/push hashes, clean status, upstream equality and coordinator delivery accompany the final handoff. Product/source findings remain historical observations at the reviewed base until coordinator fixes and reruns establish otherwise.
